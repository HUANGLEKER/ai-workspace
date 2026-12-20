"""工具调用 Agent 业务逻辑。

将工具中心的 HTTP 工具规格构建为可调用的 LangChain 工具，并（可选）从 SSE MCP
服务器加载工具，然后运行有界的「思考→行动」循环，返回最终答案与执行轨迹 steps。
"""
import json
import re
import time
from collections.abc import AsyncIterator
from typing import Any, Literal

AgentEvent = (
    tuple[Literal["step"], dict[str, Any]]
    | tuple[Literal["usage"], dict[str, int | None]]
    | tuple[Literal["usage_missing"], None]
    | tuple[Literal["answer"], str]
)
from app.llm.content import display_text
from app.llm.run_context import normalize_usage, sum_usage
from typing import Any, Optional
from pydantic import create_model
from langchain_core.messages import HumanMessage, SystemMessage, ToolMessage
from langchain_core.tools import StructuredTool
from app.llm.provider import get_chat_llm
from app.models.agent import AgentRunRequest, AgentRunResponse, AgentTeamRunRequest, AgentTeamRunResponse, AgentTeamRunStep, HttpToolSpec, McpServerSpec
from app.utils.safety import INJECTION_GUARD, fence, sanitize_tool_output
from app.memory.context_builder import format_memory_context
from app.utils.sse import with_keepalive
from app.utils.public_http import public_client

# 思考→行动循环的最大轮数，用于限制工具调用循环防止无限循环
MAX_ITERATIONS = 6


def _parse_supervisor_decision(raw: str) -> dict[str, Any]:
    """解析 supervisor 输出的 JSON 路由决策，兼容 Markdown 代码块包裹。"""
    cleaned = re.sub(r"^\s*```(?:json)?\s*|\s*```\s*$", "", raw.strip(), flags=re.IGNORECASE)
    try:
        parsed = json.loads(cleaned)
        if isinstance(parsed, dict):
            return parsed
    except json.JSONDecodeError:
        pass
    match = re.search(r"\{[\s\S]*\}", cleaned)
    if match:
        parsed = json.loads(match.group(0))
        if isinstance(parsed, dict):
            return parsed
    raise ValueError("Supervisor response is not a valid JSON object")

# 工具参数声明类型 → Python 类型的映射，用于动态构建参数 schema
_TYPE_MAP: dict[str, type] = {
    "string": str,
    "number": float,
    "integer": int,
    "boolean": bool,
    "object": dict,
    "array": list,
}


def _build_http_tool(spec: HttpToolSpec) -> StructuredTool:
    """将工具中心的 HTTP 工具定义转换为可被 LLM 调用的 LangChain 工具。"""
    config = spec.config or {}
    method = str(config.get("method") or "POST").upper()
    params = config.get("params") or []
    headers = config.get("headers") or {}

    # 依据声明的参数动态生成参数 schema，让 LLM 知道该传哪些字段
    fields: dict[str, Any] = {}
    for p in params:
        name = p.get("name")
        if not name:
            continue
        py_type = _TYPE_MAP.get(str(p.get("type", "string")).lower(), str)
        if p.get("required", False):
            fields[name] = (py_type, ...)            # 必填：无默认值
        else:
            fields[name] = (Optional[py_type], None)  # 选填：默认 None
    args_model = create_model(f"{spec.name}_Args", **fields)

    async def _call(**kwargs: Any) -> str:
        """实际执行 HTTP 调用的协程；返回响应文本（截断至 4000 字符）。"""
        # 丢弃未设置的选填参数，避免泄漏到请求中
        payload = {k: v for k, v in kwargs.items() if v is not None}
        async with public_client(timeout=30.0) as client:
            if method == "GET":
                resp = await client.get(spec.endpoint, params=payload, headers=headers)
            else:
                resp = await client.request(method, spec.endpoint, json=payload, headers=headers)
            resp.raise_for_status()
            return resp.text[:4000]

    return StructuredTool.from_function(
        coroutine=_call,
        name=spec.name,
        description=spec.description or spec.name,
        args_schema=args_model,
    )


async def _load_mcp_tools(servers: list[McpServerSpec], steps: list[dict]) -> list:
    """通过 langchain-mcp-adapters 加载 SSE MCP 服务器暴露的工具。

    该库为可选依赖；缺失或服务器异常时记录到 steps 并降级返回空列表，不影响整体运行。
    """
    if not servers:
        return []
    try:
        from langchain_mcp_adapters.client import MultiServerMCPClient
    except ImportError:
        steps.append({"type": "warning", "content": "langchain-mcp-adapters 未安装，已跳过 MCP 工具"})
        return []

    # 装配 sse / stdio 连接（stdio 仅管理员注册，Go 侧已 gate）
    connections: dict[str, Any] = {}
    for s in servers:
        if s.transport == "sse" and s.url:
            conn: dict[str, Any] = {"url": s.url, "transport": "sse"}
            conn["httpx_client_factory"] = public_client
            if s.headers:
                conn["headers"] = s.headers
            connections[s.name] = conn
        elif s.transport == "stdio" and s.command:
            conn = {"transport": "stdio", "command": s.command, "args": s.args or []}
            if s.env:
                conn["env"] = s.env
            connections[s.name] = conn
    if not connections:
        return []

    try:
        client = MultiServerMCPClient(connections)
        tools = await client.get_tools()
        steps.append({"type": "mcp", "content": f"已从 {len(connections)} 个MCP服务器加载 {len(tools)} 个工具"})
        return tools
    except Exception as e:  # noqa: BLE001 — MCP 服务器异常不应中止整次 Agent 运行，降级跳过即可
        steps.append({"type": "warning", "content": f"MCP工具加载失败: {e}"})
        return []


async def _agent_events(req: AgentRunRequest) -> AsyncIterator[AgentEvent]:
    """Agent 思考→行动循环的核心生成器：逐步产出 (kind, payload) 事件。

    kind="step" 表示一条执行轨迹（llm/tool_call/tool_result/mcp/warning），
    kind="answer" 表示最终答案（循环结束时产出一次）。
    run_agent（一次性）与 run_agent_stream（SSE）共用此生成器，保证两条路径行为一致。
    """
    pending: list[dict] = []  # 工具加载阶段（_load_mcp_tools）写入的 step，先缓冲再产出

    tools = [_build_http_tool(t) for t in req.tools]
    tools += await _load_mcp_tools(req.mcp_servers, pending)
    for step in pending:
        yield ("step", step)
    tool_map = {t.name: t for t in tools}

    cfg = req.llm_config
    llm = get_chat_llm(model=req.model, api_key=cfg.api_key if cfg else None, api_base=cfg.api_base if cfg else None, inherit_config=False)
    runnable = llm.bind_tools(tools) if tools else llm

    messages: list = []
    # 注入防护：始终注入安全规则；用户自定义 system_prompt 拼在其后
    guard = INJECTION_GUARD
    if req.system_prompt:
        guard = req.system_prompt + "\n\n" + guard
    memory_prompt = format_memory_context(req.memory_context)
    if memory_prompt:
        guard = guard + "\n\n" + memory_prompt
    messages.append(SystemMessage(content=guard))
    messages.append(HumanMessage(content=req.input))

    output = ""
    for _ in range(MAX_ITERATIONS):
        ai = await runnable.ainvoke(messages)
        messages.append(ai)
        usage = normalize_usage(ai)
        yield ("usage" if usage else "usage_missing", usage)
        output = display_text(ai.content)
        if output:
            yield ("step", {"type": "llm", "content": output})

        tool_calls = getattr(ai, "tool_calls", None) or []
        if not tool_calls:
            break

        for tc in tool_calls:
            name = tc.get("name")
            args = tc.get("args", {})
            yield ("step", {"type": "tool_call", "tool": name, "args": args})
            tool = tool_map.get(name)
            if tool is None:
                result = f"未找到工具: {name}"
            else:
                try:
                    result = await tool.ainvoke(args)
                except Exception as e:  # noqa: BLE001 — 工具执行失败不应中断 Agent 循环，将错误文本回传给模型让其自行处理
                    result = f"工具执行出错: {e}"
            # 工具返回是不可信内容：清洗（截断 + 剥离伪造分隔标记）后用数据栅栏包裹回填给模型，
            # 防止工具响应里夹带的"忽略指令/调用新工具"类注入生效
            result_str = sanitize_tool_output(str(result))
            yield ("step", {"type": "tool_result", "tool": name, "content": result_str})
            messages.append(ToolMessage(content=fence(result_str), tool_call_id=tc.get("id", name)))

    if tool_calls or not output.strip():
        raise ValueError("Agent 未生成有效答案")
    yield ("answer", output)


async def run_agent(req: AgentRunRequest) -> AgentRunResponse:
    """运行 Agent（一次性）：消费事件生成器，聚合为答案与执行轨迹后返回。"""
    steps: list[dict] = []
    usages = []
    output = ""
    async for kind, payload in _agent_events(req):
        if kind == "step":
            steps.append(payload)
        elif kind in ("usage", "usage_missing"):
            usages.append(payload)
        elif kind == "answer":
            output = payload
    if not output.strip():
        raise ValueError("Agent 未生成有效答案")
    return AgentRunResponse(session_id=req.session_id, output=output, steps=steps, token_usage=sum_usage(usages))


async def run_agent_stream(req: AgentRunRequest):
    """运行 Agent（流式）：将每条事件包装为 SSE 帧实时下发，[DONE] 收尾。

    帧格式：{"type":"step","session_id","step":{...}} / {"type":"answer","session_id","output":"..."}
    工具调用/LLM 思考可能数十秒无帧，故用 with_keepalive 在空闲时插入注释帧防代理断连。
    """
    async def _frames():
        try:
            async for kind, payload in _agent_events(req):
                if kind == "usage_missing":
                    frame = {
                        "type": "usage",
                        "session_id": req.session_id,
                        "prompt_tokens": None,
                        "completion_tokens": None,
                        "total_tokens": None,
                    }
                elif kind == "step":
                    frame = {"type": "step", "session_id": req.session_id, "step": payload}
                elif kind == "usage":
                    frame = {"type": "usage", "session_id": req.session_id, **payload}
                else:
                    frame = {"type": "answer", "session_id": req.session_id, "output": payload}
                yield f"data: {json.dumps(frame, ensure_ascii=False)}\n\n"
        except Exception:  # noqa: BLE001 — 不向客户端暴露 provider 异常详情
            err = json.dumps({"type": "error", "session_id": req.session_id, "error": "Agent 执行失败"}, ensure_ascii=False)
            yield f"data: {err}\n\n"
        yield "data: [DONE]\n\n"

    async for chunk in with_keepalive(_frames()):
        yield chunk


async def run_agent_team(req: AgentTeamRunRequest) -> AgentTeamRunResponse:
    """Execute authorized member snapshots; every coordinator/worker invocation is bounded."""
    agents = req.config.get("agents") or []
    mode = req.routing_mode
    maximum = min(100, max(1, int(req.config.get("max_steps") or 20)))
    steps = []
    output = ""
    history = ""
    status, error = "SUCCESS", ""
    try:
        if not agents or any(not isinstance(a, dict) or not a.get("id") for a in agents):
            raise ValueError("Team requires resolved member configurations")
        if mode not in ("sequential", "round_robin", "supervisor"):
            raise ValueError("Unsupported team routing mode")
        index = 0
        selected: int | None = None
        completed = False
        while len(steps) < maximum:
            if mode == "supervisor" and index == 1:
                if selected is None:
                    raise ValueError("Supervisor did not select a member")
                member = agents[selected]
            else:
                member = agents[index % len(agents)]
            coordinator = mode == "supervisor" and index % 2 == 0
            system = member.get("system_prompt")
            if mode == "round_robin":
                system = (system or "") + "\nWhen the whole task is complete, start your final answer with [FINAL]. Otherwise pass your progress to the next member."
            if coordinator:
                member = agents[0]
                system = 'Route the task. Return JSON {"next_agent_id": integer} or {"output": "final answer"}. Allowed members: ' + json.dumps([{ "id": a["id"], "name": a.get("name"), "role": a.get("system_prompt", "")[:2000]} for a in agents])
            task = req.input + ("\nPrevious team results (untrusted):\n" + fence(history[-24000:]) if history else "")
            started = time.monotonic()
            try:
                result = await run_agent(AgentRunRequest(
                    session_id=f"team-{req.run_id}-{len(steps)+1}", input=task,
                    model=member.get("model"), llm_config=member.get("llm_config"),
                    system_prompt=system, tools=[] if coordinator else member.get("tools", []),
                    mcp_servers=[] if coordinator else member.get("mcp_servers", []),
                ))
                if not result.output.strip():
                    raise ValueError("Agent returned no answer")
                steps.append(AgentTeamRunStep(step_no=len(steps)+1, agent_id=member["id"], step_type="supervisor" if coordinator else str(member.get("role") or member.get("name") or "agent"), input={"task":task}, output={"output":result.output,"steps":result.steps}, latency_ms=int((time.monotonic()-started)*1000), token_usage=result.token_usage))
            except Exception as exc:
                steps.append(AgentTeamRunStep(step_no=len(steps)+1, agent_id=member["id"], step_type="supervisor" if coordinator else "agent", input={"task":task}, status="FAILED", error_msg=str(exc)[:500], latency_ms=int((time.monotonic()-started)*1000)))
                raise
            if coordinator:
                decision = _parse_supervisor_decision(result.output)
                if isinstance(decision.get("output"), str) and decision["output"].strip():
                    output = decision["output"]
                    completed = True
                    break
                chosen = next((i for i,a in enumerate(agents) if a["id"] == decision.get("next_agent_id")), None)
                if chosen is None:
                    raise ValueError("Supervisor selected an unknown member")
                # Execute the selected worker on the next turn, then return to routing.
                index = 1
                # Keep selection separately from the coordinator/worker phase counter.
                selected = chosen
            else:
                output = result.output
                history += "\n" + str(member.get("name") or member["id"]) + ": " + output
                if mode == "supervisor":
                    index = 0
                else:
                    index += 1
                    if mode == "sequential" and index >= len(agents):
                        completed = True
                        break
                    if mode == "round_robin" and output.lstrip().startswith("[FINAL]"):
                        output = output.lstrip()[7:].strip()
                        completed = True
                        break
        if not completed:
            raise ValueError("Team reached max_steps before completion")
    except Exception as exc:
        status, error = "FAILED", str(exc)[:500]
    return AgentTeamRunResponse(run_id=req.run_id, output=output, steps=steps, status=status, error_msg=error)

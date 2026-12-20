"""工作流执行引擎（P3-1 / Sprint 13 partial）。

执行画布序列化的 definition JSON：从入口节点沿出边路径逐节点运行，condition/switch
节点可选择下一条路径；节点输出以 node id 存入共享变量表，供下游节点用
{{nodeId}} 模板引用。definition 为空时回退默认单节点（向后兼容）。

definition schema:
    {
      "nodes": [{"id": "...", "type": "start|llm|http|search|condition|switch|transform|end", "data": {...}}],
      "edges": [{"source": "id", "target": "id", "sourceHandle": "true|false", "label": "case"}]
    }
节点 data 约定：
    start:  无（入口，把 inputs 注入变量表，含 inputs.input/inputs.prompt）
    llm:    {"prompt": "模板，可含 {{input}} {{节点id}}"}
    http:   {"method": "GET|POST", "url": "...", "body": "模板字符串"}
    search: {"query": "搜索词模板，可含 {{input}} {{节点id}}", "topK": 3}（联网搜索，输出格式化网页片段）
    condition: {"expression": "{{input}} == 'yes'"}（按 true/false 出边路由）
    switch: {"value": "{{type}}"}（按出边 label/sourceHandle/data.branch 匹配，支持 default）
    transform: {"template": "...", "format": "text|json"}（模板转换）
    end:    无（终点，把上游变量作为最终 outputs.result）
"""
import asyncio
import copy
import hashlib
import json
import re
from datetime import datetime, timedelta, timezone
from typing import Any

import httpx
from langchain_core.messages import HumanMessage

from app.llm.content import display_text
from app.llm.provider import get_chat_llm
from app.llm.run_context import record_usage, record_external_usage
from app.memory.context_builder import format_memory_context
from app.models.memory import MemoryReference
from app.utils.public_http import public_client
from contextvars import ContextVar
resources_context: ContextVar[dict[str, Any] | None] = ContextVar("workflow_resources", default=None)
from app.models.workflow import (
    WorkflowApprovalResult,
    WorkflowCheckpoint,
    WorkflowRunRequest,
    WorkflowRunResponse,
    WorkflowStepResult,
)

_VAR_RE = re.compile(r"\{\{\s*([\w.-]+)\s*\}\}")
MAX_NODES = 50  # 单次执行节点数上限，防御异常大图
_UNSUPPORTED_RELIABLE_NODES = {"loop", "parallel", "join"}
_END_CURSOR = "__workflow_end__"


class WorkflowExecutionError(Exception):
    """可转换为可靠 Runtime 结构化错误的执行异常。"""

    def __init__(
        self,
        code: str,
        message: str,
        node_id: str | None = None,
        *,
        retryable: bool = False,
        side_effect: str = "NONE",
    ):
        super().__init__(message)
        self.code = code
        self.node_id = node_id
        self.retryable = retryable
        self.side_effect = side_effect


def _canonical_hash(value: Any) -> str:
    encoded = json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return f"sha256:{hashlib.sha256(encoded.encode()).hexdigest()}"


def validate_definition_hash(
    definition: dict[str, Any], expected_hash: str, definition_snapshot: str | None = None
) -> None:
    if definition_snapshot is None:
        actual_hash = _canonical_hash(definition)
    else:
        try:
            snapshot_definition = json.loads(definition_snapshot)
        except json.JSONDecodeError as exc:
            raise WorkflowExecutionError(
                "CHECKPOINT_CONFLICT", "工作流 definition snapshot 不是合法 JSON"
            ) from exc
        if snapshot_definition != definition:
            raise WorkflowExecutionError(
                "CHECKPOINT_CONFLICT", "工作流 definition 与 snapshot 不匹配"
            )
        actual_hash = f"sha256:{hashlib.sha256(definition_snapshot.encode()).hexdigest()}"
    if actual_hash != expected_hash:
        raise WorkflowExecutionError("CHECKPOINT_CONFLICT", "工作流 definition hash 不匹配")


def _validate_execution_node(node: dict[str, Any], *, reliable: bool, depth: int = 0) -> None:
    """Reject non-resumable approvals before any node (including siblings) runs."""
    kind = _node_type(node)
    node_id = str(node.get("id") or "") or None
    if depth > 10:
        raise WorkflowExecutionError("INVALID_DEFINITION", "嵌套节点超过上限", node_id)
    if kind == "approval" and (not reliable or depth):
        raise WorkflowExecutionError(
            "UNSUPPORTED_CONTROL_FLOW", "approval 仅支持可靠模式的顶层节点", node_id
        )
    if reliable and (kind in _UNSUPPORTED_RELIABLE_NODES or (depth and kind == "wait")):
        raise WorkflowExecutionError(
            "UNSUPPORTED_CONTROL_FLOW", f"可靠模式不支持此位置的 {kind} 节点", node_id
        )

    data = node.get("data") or {}
    if kind == "parallel":
        for branch in data.get("branches") or []:
            if isinstance(branch, dict) and isinstance(branch.get("node"), dict):
                _validate_execution_node(branch["node"], reliable=reliable, depth=depth + 1)
    if kind not in {"retry", "approval", "wait", "start", "end"}:
        try:
            retries = _node_max_retries(node)
        except (TypeError, ValueError) as exc:
            raise WorkflowExecutionError("INVALID_DEFINITION", str(exc), node_id) from exc
        if retries > 0 and node_capability(node) == "NON_IDEMPOTENT_WRITE":
            raise WorkflowExecutionError(
                "INVALID_DEFINITION", "非幂等写节点禁止配置自动重试", node_id
            )
    if kind == "retry" and isinstance(data.get("node"), dict):
        _validate_execution_node(data["node"], reliable=reliable, depth=depth + 1)


def validate_reliable_control_flow(definition: dict[str, Any]) -> None:
    nodes = definition.get("nodes") or []
    node_ids: set[str] = set()
    indegree: dict[str, int] = {}
    adjacency: dict[str, list[str]] = {}
    for node in nodes:
        node_id = str(node.get("id") or "")
        if not node_id or node_id in node_ids:
            raise WorkflowExecutionError(
                "INVALID_DEFINITION", "可靠工作流节点 ID 缺失或重复", node_id or None
            )
        node_ids.add(node_id)
        indegree[node_id] = 0
        if node_id == _END_CURSOR:
            raise WorkflowExecutionError(
                "INVALID_DEFINITION",
                f"节点 ID {_END_CURSOR} 为 Runtime 保留值",
                node_id,
            )
        _validate_execution_node(node, reliable=True)

    for edge in definition.get("edges") or []:
        source = str(edge.get("source") or "")
        target = str(edge.get("target") or "")
        if source not in node_ids or target not in node_ids:
            raise WorkflowExecutionError(
                "INVALID_DEFINITION", "可靠工作流边引用不存在的节点"
            )
        adjacency.setdefault(source, []).append(target)
        indegree[target] += 1

    _validate_graph_edges(nodes, definition.get("edges") or [], reliable=True)

    queue = [node_id for node_id, degree in indegree.items() if degree == 0]
    visited = 0
    while queue:
        node_id = queue.pop()
        visited += 1
        for target in adjacency.get(node_id, []):
            indegree[target] -= 1
            if indegree[target] == 0:
                queue.append(target)
    if visited != len(node_ids):
        raise WorkflowExecutionError(
            "UNSUPPORTED_CONTROL_FLOW", "可靠模式不支持有向环"
        )


def node_capability(node: dict[str, Any]) -> str:
    """分类节点的可重放能力；写操作仅在显式声明时视为幂等。"""
    node_type = _node_type(node)
    data = node.get("data") or {}
    if node_type == "retry":
        child = data.get("node")
        if isinstance(child, dict):
            return node_capability(child)
        return "PURE"
    if node_type == "parallel":
        # A group retry repeats completed siblings, even if only a read failed.
        capabilities = {
            node_capability(branch["node"])
            for branch in data.get("branches") or []
            if isinstance(branch, dict) and isinstance(branch.get("node"), dict)
        }
        if "NON_IDEMPOTENT_WRITE" in capabilities:
            return "NON_IDEMPOTENT_WRITE"
        if "IDEMPOTENT_WRITE" in capabilities:
            return "IDEMPOTENT_WRITE"
        return "READ_ONLY" if "READ_ONLY" in capabilities else "PURE"
    if node_type in {"http", "webhook"}:
        method = str(data.get("method") or ("POST" if node_type == "webhook" else "GET")).upper()
        if method in {"GET", "HEAD"}:
            return "READ_ONLY"
        if data.get("idempotent") is True:
            return "IDEMPOTENT_WRITE"
        return "NON_IDEMPOTENT_WRITE"
    if node_type == "agent":
        return "NON_IDEMPOTENT_WRITE"
    return "PURE"


def action_key(run_id: str, node_id: str, attempt: int) -> str:
    return f"workflow:{run_id}:{node_id}:a{attempt}"


def _render(template: str, vars: dict[str, Any]) -> str:
    """用变量表替换模板中的 {{key}}；未命中的占位符替换为空串。"""
    return _VAR_RE.sub(lambda m: str(vars.get(m.group(1), "")), template or "")


def _node_type(node: dict) -> str:
    data = node.get("data") or {}
    return str(node.get("type") or data.get("kind") or "")


def _edge_branch(edge: dict) -> str:
    data = edge.get("data") or {}
    for source, keys in ((edge, ("branch", "condition", "case")),
                         (data, ("branch", "condition", "case")),
                         (edge, ("sourceHandle", "label"))):
        for key in keys:
            raw = source.get(key)
            if raw is not None and str(raw).strip():
                return str(raw).strip().lower()
    return ""


def _normalize_branch_key(node_type: str, edge: dict) -> str:
    key = _edge_branch(edge)
    if key in ("else", "*"):
        key = "default"
    if node_type == "condition":
        key = {"yes": "true", "1": "true", "no": "false", "0": "false"}.get(key, key)
    return key


def _validate_graph_edges(nodes: list[dict], edges: list[dict], *, reliable: bool) -> None:
    node_map = {str(n.get("id") or ""): n for n in nodes if n.get("id")}
    outgoing: dict[str, list[dict]] = {nid: [] for nid in node_map}
    for edge in edges:
        src = str(edge.get("source") or "")
        dst = str(edge.get("target") or "")
        if src in node_map and dst in node_map:
            outgoing[src].append(edge)

    def fail(msg: str, node_id: str) -> None:
        if reliable:
            raise WorkflowExecutionError("INVALID_DEFINITION", msg, node_id)
        raise ValueError(msg)

    for nid, node in node_map.items():
        ntype = _node_type(node)
        outs = outgoing[nid]
        if ntype not in ("condition", "switch"):
            if len(outs) > 1:
                fail(f"普通节点 {nid} 最多允许一条出边", nid)
            continue
        if not outs:
            fail(f"分支节点 {nid} 必须至少有一条出边", nid)
        seen: set[str] = set()
        for edge in outs:
            key = _normalize_branch_key(ntype, edge)
            if ntype == "condition" and key not in ("true", "false", "default"):
                fail("条件分支必须指定 true、false 或 default", nid)
            if not key or key in seen or not edge.get("target"):
                fail("分支为空、重复或缺少目标", nid)
            seen.add(key)
        if ntype == "condition" and not (("true" in seen and "false" in seen) or "default" in seen):
            fail("条件节点必须同时覆盖 true/false 分支或提供 default 分支", nid)


def _substitute_template_vars(expr: str, variables: dict[str, Any]) -> tuple[str, dict[str, Any]]:
    """Replace {{var}} placeholders safely.

    Outside string literals, placeholders are bound to synthetic identifiers in eval_vars
    so real runtime types (empty string, 0, False, None, lists, dicts) are preserved.
    Inside string literals, placeholders are rendered as text.
    """
    eval_vars = dict(variables)
    result: list[str] = []
    i = 0
    n = len(expr)
    in_quote: str | None = None
    tpl_index = 0
    while i < n:
        ch = expr[i]
        if in_quote is not None:
            if ch == "\\" and i + 1 < n:
                result.append(expr[i : i + 2])
                i += 2
                continue
            if ch == in_quote:
                in_quote = None
                result.append(ch)
                i += 1
                continue
        elif ch in ("'", '"'):
            in_quote = ch
            result.append(ch)
            i += 1
            continue
        if ch == "{" and i + 1 < n and expr[i + 1] == "{":
            end = expr.find("}}", i + 2)
            if end != -1:
                key = expr[i + 2 : end].strip()
                if re.fullmatch(r"[\w.-]+", key):
                    if key.startswith("_") or key not in variables:
                        raise ValueError(f"表达式变量不可用: {key}")
                    if in_quote is not None:
                        # Expand only after parsing, so input cannot alter the AST.
                        result.append(expr[i : end + 2])
                    else:
                        alias = f"wf_tpl_{tpl_index}"
                        while alias in eval_vars:
                            tpl_index += 1
                            alias = f"wf_tpl_{tpl_index}"
                        eval_vars[alias] = variables[key]
                        result.append(alias)
                        tpl_index += 1
                    i = end + 2
                    continue
        result.append(ch)
        i += 1
    return "".join(result), eval_vars


def _eval_expression(expr: str, vars: dict[str, Any]) -> Any:
    from app.workflow.expressions import MAX_SIZE, evaluate

    def render_literal(value: str) -> str:
        remaining = MAX_SIZE

        def substitute(match: re.Match[str]) -> str:
            nonlocal remaining
            key = match.group(1)
            if key.startswith("_") or key not in vars:
                raise ValueError(f"表达式变量不可用: {key}")
            text = str(vars[key])
            remaining -= len(text)
            if remaining < 0:
                raise ValueError("表达式结果超出上限")
            return text

        return _VAR_RE.sub(substitute, value)

    normalized, eval_vars = _substitute_template_vars(expr, vars)
    return evaluate(normalized, eval_vars, render_literal=render_literal)


def _eval_code(expr: str, vars: dict[str, Any]) -> Any:
    return _eval_expression(expr, vars)


def _pick_user_input(inputs: dict[str, Any]) -> Any:
    for key in ("input", "prompt"):
        if key in inputs and inputs[key] is not None:
            return inputs[key]
    return ""


def _node_max_retries(node: dict[str, Any]) -> int:
    data = node.get("data") or {}
    raw = data.get("maxRetries")
    if raw is None:
        raw = data.get("max_retries")
    if raw is None or raw == "":
        return 0
    retries = int(raw)
    if not 0 <= retries <= 10:
        raise ValueError("重试次数必须为 0—10")
    return retries


async def _run_node_with_retry(
    node: dict,
    vars: dict[str, Any],
    model: str | None,
    memory_prompt: str = "",
    request_headers: dict[str, str] | None = None,
) -> Any:
    ntype = _node_type(node)
    if ntype in {"retry", "approval", "wait", "start", "end"}:
        return await _run_node(node, vars, model, memory_prompt, request_headers=request_headers)
    max_retries = _node_max_retries(node)
    if max_retries <= 0:
        return await _run_node(node, vars, model, memory_prompt, request_headers=request_headers)
    if node_capability(node) == "NON_IDEMPOTENT_WRITE":
        raise WorkflowExecutionError(
            "INVALID_DEFINITION",
            "非幂等写节点禁止配置自动重试",
            str(node.get("id") or "") or None,
        )
    last_error: Exception | None = None
    for attempt in range(1, max_retries + 2):
        try:
            return await _run_node(
                node,
                {**vars, "attempt": attempt},
                model,
                memory_prompt,
                request_headers=request_headers,
            )
        except Exception as exc:
            last_error = exc
            if attempt > max_retries:
                break
    assert last_error is not None
    raise last_error


def _json_or_text(value: str) -> Any:
    try:
        return json.loads(value)
    except (TypeError, json.JSONDecodeError):
        return value


def _topo_order(nodes: list[dict], edges: list[dict]) -> list[str]:
    """对节点做拓扑排序，返回执行顺序的 node id 列表；有环或缺节点时抛 ValueError。"""
    ids = [n["id"] for n in nodes]
    idset = set(ids)
    indeg = {i: 0 for i in ids}
    adj: dict[str, list[str]] = {i: [] for i in ids}
    for e in edges:
        src, dst = e.get("source"), e.get("target")
        if src not in idset or dst not in idset:
            continue  # 悬空边忽略
        adj[src].append(dst)
        indeg[dst] += 1
    # Kahn 算法，入度 0 的节点按原始顺序入队（保证确定性）
    queue = [i for i in ids if indeg[i] == 0]
    order: list[str] = []
    while queue:
        cur = queue.pop(0)
        order.append(cur)
        for nxt in adj[cur]:
            indeg[nxt] -= 1
            if indeg[nxt] == 0:
                queue.append(nxt)
    if len(order) != len(ids):
        raise ValueError("工作流存在环或不可达节点")
    return order


async def _run_node(
    node: dict,
    vars: dict[str, Any],
    model: str | None,
    memory_prompt: str = "",
    request_headers: dict[str, str] | None = None,
) -> Any:
    """执行单个节点，返回其输出文本。"""
    ntype = _node_type(node)
    data = node.get("data") or {}

    if ntype == "start":
        # start 已在初始化时注入 inputs；end 透传上游结果
        return str(vars.get("input", ""))

    if ntype == "end":
        return vars.get("_last", vars.get("input", ""))

    if ntype == "llm":
        prompt = _render(str(data.get("prompt", "")), vars)
        if memory_prompt:
            prompt = memory_prompt + "\n\n" + prompt
        node_id = str(node.get("id") or "")
        snapshot = (resources_context.get() or {}).get(node_id)
        if isinstance(snapshot, dict):
            node_model = str(snapshot.get("model") or "").strip() or model
            llm_cfg = snapshot.get("llm_config") or {}
            if llm_cfg:
                llm = get_chat_llm(
                    model=node_model,
                    api_key=llm_cfg.get("api_key"),
                    api_base=llm_cfg.get("api_base"),
                    inherit_config=False,
                )
            else:
                llm = get_chat_llm(model=node_model, inherit_config=False)
        else:
            node_model = str(data.get("model") or "").strip() or model
            llm = get_chat_llm(model=node_model)
        resp = await llm.ainvoke([HumanMessage(content=prompt)])
        record_usage(resp)
        return display_text(resp.content)

    if ntype == "http":
        method = str(data.get("method", "GET")).upper()
        url = _render(str(data.get("url", "")), vars)
        body_tpl = data.get("body")
        async with public_client(timeout=30.0) as client:
            if method == "GET":
                resp = await client.get(url, headers=request_headers)
            else:
                payload = _render(str(body_tpl), vars) if body_tpl else None
                # body 模板渲染后若是合法 JSON 则按 JSON 发送，否则按原始文本
                try:
                    resp = await client.request(
                        method,
                        url,
                        json=json.loads(payload) if payload else None,
                        headers=request_headers,
                    )
                except (json.JSONDecodeError, TypeError):
                    resp = await client.request(
                        method, url, content=payload, headers=request_headers
                    )
            resp.raise_for_status()
            return resp.text[:4000]

    if ntype == "search":
        # 联网搜索节点：渲染查询模板 → search_web_results（自带硬超时 + 失败降级）→
        # 把结果格式化为带编号的网页片段文本，供下游 {{节点id}} 引用
        from app.utils.web_search import search_web_results

        query = _render(str(data.get("query") or "{{input}}"), vars)
        try:
            top_k = int(data.get("topK") or data.get("top_k") or 3)
        except (TypeError, ValueError):
            top_k = 3
        sources = await search_web_results(query, top_k=top_k)
        if not sources:
            return "未搜索到相关结果。"
        return "\n\n---\n\n".join(
            f"[{i + 1}] {s.file_name}\n{s.content}" for i, s in enumerate(sources)
        )

    if ntype == "condition":
        expr = str(data.get("expression") or data.get("condition") or "").strip()
        if not expr:
            return False
        return bool(_eval_expression(expr, vars))

    if ntype == "switch":
        value = data.get("value")
        if value is None or value == "":
            value = data.get("expression") or "{{input}}"
        return _render(str(value), vars)

    if ntype == "transform":
        rendered = _render(str(data.get("template") or data.get("output") or data.get("value") or ""), vars)
        if str(data.get("format") or "").lower() == "json":
            return json.loads(rendered)
        return rendered

    if ntype == "loop":
        raw_items = data.get("items")
        if isinstance(raw_items, str):
            rendered_items = _render(raw_items, vars)
            parsed = _json_or_text(rendered_items)
            items = parsed if isinstance(parsed, list) else [parsed]
        else:
            items = raw_items if isinstance(raw_items, list) else []
        template = str(data.get("template") or "{{item}}")
        outputs: list[Any] = []
        for idx, item in enumerate(items):
            loop_vars = {**vars, "item": item, "index": idx}
            outputs.append(_json_or_text(_render(template, loop_vars)))
        return outputs

    if ntype == "parallel":
        branches = data.get("branches") if isinstance(data.get("branches"), list) else []

        async def run_branch(branch: dict[str, Any], idx: int) -> Any:
            branch_vars = copy.deepcopy(vars)
            branch_vars["branch"] = branch.get("id") or idx
            if "node" in branch and isinstance(branch["node"], dict):
                child = {**branch["node"], "id": branch["node"].get("id") or f"{node.get('id')}:{idx}"}
                return await _run_node(child, branch_vars, model, memory_prompt)
            return _json_or_text(_render(str(branch.get("template") or branch.get("value") or ""), branch_vars))

        return await asyncio.gather(*(run_branch(b, i) for i, b in enumerate(branches)))

    if ntype == "join":
        source = vars.get(str(data.get("source") or ""), vars.get("_last", ""))
        separator = str(data.get("separator", "\n"))
        if isinstance(source, list):
            return separator.join(str(item) for item in source)
        if isinstance(source, dict):
            return separator.join(str(item) for item in source.values())
        return str(source)

    if ntype == "retry":
        child = data.get("node")
        if not isinstance(child, dict):
            raise ValueError("retry 节点需要 data.node 子节点")
        child = {**child, "id": child.get("id") or node.get("id")}
        child_capability = node_capability(child)
        if child_capability == "NON_IDEMPOTENT_WRITE":
            return await _run_node(
                child,
                {**vars, "attempt": 1},
                model,
                memory_prompt,
                request_headers=request_headers,
            )
        max_retries = int(data.get("maxRetries") or data.get("max_retries") or 0)
        if not 0 <= max_retries <= 10: raise ValueError("重试次数必须为 0—10")
        last_error: Exception | None = None
        for attempt in range(1, max_retries + 2):
            retry_vars = {**vars, "attempt": attempt}
            try:
                output = await _run_node(
                    child,
                    retry_vars,
                    model,
                    memory_prompt,
                    request_headers=request_headers,
                )
                return {"output": output, "retry_count": attempt - 1}
            except Exception as exc:
                last_error = exc
                if attempt > max_retries:
                    break
        if isinstance(last_error, httpx.TimeoutException):
            raise last_error
        raise ValueError(f"retry 节点失败: {last_error}")

    if ntype == "wait":
        seconds = float(data.get("seconds") or data.get("delaySeconds") or 0)
        await asyncio.sleep(min(max(seconds, 0), 5))
        return {"status": "WAITING_COMPLETED", "seconds": seconds}

    if ntype == "approval":
        raise WorkflowExecutionError("UNSUPPORTED_CONTROL_FLOW", "approval 需要可靠执行器暂停")

    if ntype == "webhook":
        url = _render(str(data.get("url", "")), vars)
        if not url:
            raise ValueError("webhook 节点需要 url")
        payload_tpl = str(data.get("payload") or data.get("body") or "{}")
        payload = _json_or_text(_render(payload_tpl, vars))
        async with public_client(timeout=30.0) as client:
            resp = await client.request(
                str(data.get("method") or "POST").upper(),
                url,
                json=payload,
                headers=request_headers,
            )
            resp.raise_for_status()
            return {
                "status_code": getattr(resp, "status_code", 200) or 200,
                "body": getattr(resp, "text", ""),
            }

    if ntype == "memory":
        return memory_prompt

    if ntype in {"rag", "agent"}:
        snapshot = (resources_context.get() or {}).get(str(node.get("id") or ""))
        if not snapshot:
            raise ValueError("嵌套节点缺少 Gateway 授权的资源快照")
        if ntype == "agent":
            from app.agent.service import run_agent
            from app.models.agent import AgentRunRequest
            payload = {**snapshot, "input": _render(str(data.get("input") or "{{input}}"), vars)}
            result = await run_agent(AgentRunRequest(**payload))
            record_external_usage(result.model_dump())
            return result.output
        from app.models.rag import RagChatRequest
        from app.rag.service import stream_rag_chat
        req = RagChatRequest(**{**snapshot, "question": _render(str(data.get("query") or "{{input}}"), vars)})
        answer, sources, usage = [], [], None
        async for frame in stream_rag_chat(req):
            raw = frame.removeprefix("data: ").strip()
            if raw == "[DONE]": continue
            payload = json.loads(raw)
            if payload.get("error"): raise ValueError(payload["error"])
            if payload.get("type") == "sources": sources = payload.get("sources", [])
            if payload.get("type") == "token": answer.append(payload.get("token", ""))
            if payload.get("type") == "usage": usage = {k: payload[k] for k in ("prompt_tokens", "completion_tokens", "total_tokens")}
        result = {"output": "".join(answer), "sources": sources, "token_usage": usage}
        record_external_usage(result)
        return result

    if ntype == "code":
        expr = str(data.get("expression") or "")
        if not expr:
            raise ValueError("code 节点需要 expression")
        return _eval_code(expr, vars)

    raise ValueError(f"不支持的节点类型: {ntype}")


def _entry_node_id(nodes: list[dict], edges: list[dict]) -> str:
    for node in nodes:
        if _node_type(node) == "start":
            return node["id"]
    targets = {e.get("target") for e in edges}
    for node in nodes:
        if node["id"] not in targets:
            return node["id"]
    return nodes[0]["id"]


def _next_node_id(node: dict, output: Any, outgoing: list[dict]) -> str | None:
    ntype = _node_type(node)
    if ntype in ("switch", "condition"):
        routes = {}
        for edge in outgoing:
            key = _edge_branch(edge)
            if key in ("else", "*"):
                key = "default"
            if ntype == "condition":
                key = {"yes": "true", "1": "true", "no": "false", "0": "false"}.get(key, key)
                if key not in ("true", "false", "default"):
                    raise ValueError("条件分支必须指定 true、false 或 default")
            if not key or key in routes or not edge.get("target"):
                raise ValueError("分支为空、重复或缺少目标")
            routes[key] = edge["target"]
        value = str(output).strip().lower()
        if value not in routes and "default" not in routes:
            raise ValueError("没有匹配的分支或默认分支")
        return routes.get(value, routes.get("default"))
    if not outgoing:
        return None
    if len(outgoing) > 1:
        raise ValueError("普通节点最多允许一条出边")
    return outgoing[0].get("target")


def _reliable_checkpoint(
    next_node_id: str | None,
    variables: dict[str, Any],
    completed_nodes: list[str],
    resume_input: dict[str, Any],
) -> WorkflowCheckpoint:
    return WorkflowCheckpoint(
        next_node_id=next_node_id,
        variables=dict(variables),
        completed_nodes=completed_nodes,
        resume_input=resume_input,
    )


def _wait_until(node: dict[str, Any]) -> datetime:
    data = node.get("data") or {}
    raw_wake_at = data.get("wakeAt") or data.get("wake_at")
    if raw_wake_at:
        try:
            wake_at = datetime.fromisoformat(str(raw_wake_at).replace("Z", "+00:00"))
        except ValueError as exc:
            raise WorkflowExecutionError(
                "INVALID_WAIT", "wait 节点 wake_at 无效", str(node.get("id") or "") or None
            ) from exc
        return wake_at if wake_at.tzinfo else wake_at.replace(tzinfo=timezone.utc)
    try:
        seconds = float(data.get("seconds") or data.get("delaySeconds") or 0)
    except (TypeError, ValueError) as exc:
        raise WorkflowExecutionError(
            "INVALID_WAIT", "wait 节点 duration 无效", str(node.get("id") or "") or None
        ) from exc
    return datetime.now(timezone.utc) + timedelta(seconds=max(seconds, 0))


async def run_reliable_definition(req: WorkflowRunRequest) -> WorkflowRunResponse:
    """从 Gateway 提供的 checkpoint 执行到下一个可靠持久化边界。"""
    validate_definition_hash(
        req.definition, req.definition_hash, req.definition_snapshot
    )
    validate_reliable_control_flow(req.definition)

    nodes = req.definition.get("nodes") or []
    if not nodes:
        raise WorkflowExecutionError("INVALID_DEFINITION", "可靠工作流 definition 缺少节点")
    if len(nodes) > MAX_NODES:
        raise WorkflowExecutionError("INVALID_DEFINITION", f"节点数超过上限 {MAX_NODES}")

    edges = req.definition.get("edges") or []
    node_map = {str(node["id"]): node for node in nodes}
    _topo_order(nodes, edges)
    outgoing: dict[str, list[dict]] = {node_id: [] for node_id in node_map}
    for edge in edges:
        source, target = edge.get("source"), edge.get("target")
        if source in node_map and target in node_map:
            outgoing[source].append(edge)

    checkpoint = req.checkpoint
    user_input = _pick_user_input(req.inputs)
    memory_prompt = format_memory_context(req.memory_context)
    variables = {
        "input": user_input,
        "prompt": user_input,
        "memory": memory_prompt,
        **req.inputs,
        **checkpoint.variables,
    }
    if checkpoint.resume_input:
        variables["resume_input"] = checkpoint.resume_input
        variables.update(checkpoint.resume_input)

    completed_nodes = list(dict.fromkeys(checkpoint.completed_nodes))
    completed = set(completed_nodes)
    current = checkpoint.next_node_id or _entry_node_id(nodes, edges)
    steps: list[WorkflowStepResult] = []
    last_output = variables.get("_last", "")

    for _ in range(MAX_NODES):
        if current == _END_CURSOR:
            return WorkflowRunResponse(
                status="SUCCEEDED",
                checkpoint=_reliable_checkpoint(
                    None, variables, completed_nodes, checkpoint.resume_input
                ),
                steps=steps,
                output=last_output,
            )
        if not current:
            return WorkflowRunResponse(
                status="SUCCEEDED",
                checkpoint=_reliable_checkpoint(None, variables, completed_nodes, checkpoint.resume_input),
                steps=steps,
                output=last_output,
            )
        if current not in node_map:
            raise WorkflowExecutionError("CHECKPOINT_CONFLICT", "checkpoint 指向不存在的节点", current)
        if current in completed:
            raise WorkflowExecutionError("CHECKPOINT_CONFLICT", "checkpoint 将已完成节点设为下一节点", current)

        node = node_map[current]
        node_id = current
        node_type = _node_type(node)
        if node_type in ("wait", "approval"):
            next_node_id = _next_node_id(node, None, outgoing.get(node_id, []))
        capability = node_capability(node)
        node_action_key = (
            action_key(req.run_id, node_id, 1)
            if capability in {"IDEMPOTENT_WRITE", "NON_IDEMPOTENT_WRITE"}
            else ""
        )
        step = WorkflowStepResult(
            node_id=node_id,
            node_type=node_type,
            input_hash=_canonical_hash(variables),
            action_key=node_action_key,
            capability=capability,
        )

        if (
            capability in {"IDEMPOTENT_WRITE", "NON_IDEMPOTENT_WRITE"}
            and node_action_key not in checkpoint.prepared_actions
        ):
            step.status = "PENDING"
            step.side_effect_status = "INTENT_RECORDED"
            return WorkflowRunResponse(
                status="CHECKPOINTED",
                checkpoint=WorkflowCheckpoint(
                    next_node_id=node_id,
                    variables=dict(variables),
                    completed_nodes=completed_nodes,
                    resume_input=checkpoint.resume_input,
                    prepared_actions=[*checkpoint.prepared_actions, node_action_key],
                ),
                steps=[*steps, step],
            )

        if node_type == "wait":
            wake_at = _wait_until(node)
            step.output = {"wake_at": wake_at.isoformat()}
            steps.append(step)
            completed.add(node_id)
            completed_nodes.append(node_id)
            return WorkflowRunResponse(
                status="WAITING",
                checkpoint=_reliable_checkpoint(
                    next_node_id or _END_CURSOR,
                    variables,
                    completed_nodes,
                    checkpoint.resume_input,
                ),
                steps=steps,
                wake_at=wake_at,
            )

        if node_type == "approval":
            data = node.get("data") or {}
            try:
                approver_id = int(data.get("approverId") or data.get("approver_id"))
            except (TypeError, ValueError) as exc:
                raise WorkflowExecutionError(
                    "INVALID_APPROVAL", "approval 节点缺少合法 approver_id", node_id
                ) from exc
            approval = WorkflowApprovalResult(
                node_id=node_id,
                approver_id=approver_id,
                message=_render(
                    str(data.get("message") or "Workflow approval required."), variables
                ),
            )
            step.output = approval.model_dump()
            steps.append(step)
            completed.add(node_id)
            completed_nodes.append(node_id)
            return WorkflowRunResponse(
                status="APPROVAL_REQUIRED",
                checkpoint=_reliable_checkpoint(
                    next_node_id or _END_CURSOR,
                    variables,
                    completed_nodes,
                    checkpoint.resume_input,
                ),
                steps=steps,
                approval=approval,
            )

        request_headers = (
            {"Idempotency-Key": node_action_key}
            if capability == "IDEMPOTENT_WRITE"
            else None
        )
        try:
            output = await _run_node_with_retry(
                node, variables, req.model, memory_prompt, request_headers=request_headers
            )
        except Exception as exc:
            if (
                capability not in {"IDEMPOTENT_WRITE", "NON_IDEMPOTENT_WRITE"}
                and not isinstance(exc, httpx.TimeoutException)
            ):
                raise
            error_code = (
                "NODE_TIMEOUT"
                if isinstance(exc, httpx.TimeoutException)
                else "NODE_EXECUTION_ERROR"
            )
            if capability == "IDEMPOTENT_WRITE":
                step.status = "PENDING"
                step.side_effect_status = "EXECUTING"
                step.error = str(exc)
                return WorkflowRunResponse(
                    status="CHECKPOINTED",
                    checkpoint=WorkflowCheckpoint(
                        next_node_id=node_id,
                        variables=dict(variables),
                        completed_nodes=completed_nodes,
                        resume_input=checkpoint.resume_input,
                        prepared_actions=list(checkpoint.prepared_actions),
                    ),
                    steps=[step],
                )
            step.status = "UNKNOWN" if capability == "NON_IDEMPOTENT_WRITE" else "FAILED"
            step.side_effect_status = (
                "UNKNOWN"
                if capability in {"IDEMPOTENT_WRITE", "NON_IDEMPOTENT_WRITE"}
                else "NONE"
            )
            step.error = str(exc)
            steps.append(step)
            if capability == "NON_IDEMPOTENT_WRITE":
                return WorkflowRunResponse(
                    status="UNKNOWN",
                    checkpoint=_reliable_checkpoint(
                        node_id, variables, completed_nodes, checkpoint.resume_input
                    ),
                    steps=steps,
                    error={
                        "code": error_code,
                        "message": str(exc),
                        "retryable": False,
                        "side_effect": "UNKNOWN",
                        "node_id": node_id,
                    },
                )
            return WorkflowRunResponse(
                status="FAILED",
                checkpoint=_reliable_checkpoint(
                    node_id, variables, completed_nodes, checkpoint.resume_input
                ),
                steps=steps,
                error={
                    "code": "NODE_TIMEOUT",
                    "message": str(exc),
                    "retryable": True,
                    "side_effect": step.side_effect_status,
                    "node_id": node_id,
                },
            )
        variables[node_id] = output
        variables["_last"] = output
        step.output = output
        if capability in {"IDEMPOTENT_WRITE", "NON_IDEMPOTENT_WRITE"}:
            step.side_effect_status = "SUCCEEDED"
        steps.append(step)
        completed.add(node_id)
        completed_nodes.append(node_id)
        if node_type not in ("start", "end", "condition", "switch"):
            last_output = (
                output.get("output")
                if node_type == "retry" and isinstance(output, dict) and "output" in output
                else output
            )
        current = _next_node_id(node, output, outgoing.get(node_id, []))
        if capability in {"IDEMPOTENT_WRITE", "NON_IDEMPOTENT_WRITE"}:
            return WorkflowRunResponse(
                status="CHECKPOINTED" if current else "SUCCEEDED",
                checkpoint=_reliable_checkpoint(
                    current, variables, completed_nodes, checkpoint.resume_input
                ),
                steps=steps,
                output=last_output,
            )
        if not current or current == _END_CURSOR:
            return WorkflowRunResponse(
                status="SUCCEEDED",
                checkpoint=_reliable_checkpoint(
                    None, variables, completed_nodes, checkpoint.resume_input
                ),
                steps=steps,
                output=last_output,
            )
    raise WorkflowExecutionError("INVALID_DEFINITION", f"执行节点数超过上限 {MAX_NODES}")


async def run_definition(
    definition: str,
    inputs: dict[str, Any],
    model: str | None,
    memory_context: list[MemoryReference] | None = None,
) -> dict[str, Any]:
    """执行 definition 图，返回 outputs。definition 为空/无节点时回退默认单节点 LLM。"""
    spec = _parse(definition)
    nodes = spec.get("nodes") if spec else None

    if not nodes:
        # 向后兼容：无定义时等价于原默认图——取 prompt 调 LLM
        prompt = inputs.get("prompt") or inputs.get("input") or ""
        llm = get_chat_llm(model=model)
        memory_prompt = format_memory_context(memory_context)
        if memory_prompt:
            prompt = memory_prompt + "\n\n" + prompt
        resp = await llm.ainvoke([HumanMessage(content=prompt)])
        record_usage(resp)
        return {"result": display_text(resp.content)}

    if len(nodes) > MAX_NODES:
        raise ValueError(f"节点数超过上限 {MAX_NODES}")

    for node in nodes:
        _validate_execution_node(node, reliable=False)
    edges = spec.get("edges") or []
    _validate_graph_edges(nodes, edges, reliable=False)
    node_map = {n["id"]: n for n in nodes}
    _topo_order(nodes, edges)
    outgoing: dict[str, list[dict]] = {n["id"]: [] for n in nodes}
    for edge in edges:
        src, dst = edge.get("source"), edge.get("target")
        if src in node_map and dst in node_map:
            outgoing[src].append(edge)

    # 变量表初始化：input/prompt 均指向用户输入，便于模板引用
    user_input = _pick_user_input(inputs)
    memory_prompt = format_memory_context(memory_context)
    vars: dict[str, Any] = {"input": user_input, "prompt": user_input, "memory": memory_prompt, **inputs}

    last_output: Any = ""
    current = _entry_node_id(nodes, edges)
    executed: set[str] = set()
    for _ in range(MAX_NODES):
        if not current:
            break
        if current in executed:
            raise ValueError("工作流执行路径存在环")
        executed.add(current)
        nid = current
        node = node_map[nid]
        out = await _run_node_with_retry(node, vars, model, memory_prompt)
        vars[nid] = out
        vars["_last"] = out
        # result 取最后一个「实质」节点的输出，控制节点和 start/end 不计入
        ntype = _node_type(node)
        if ntype not in ("start", "end", "condition", "switch"):
            last_output = out.get("output") if ntype == "retry" and isinstance(out, dict) and "output" in out else out
        current = _next_node_id(node, out, outgoing.get(nid, []))
        if not current:
            break
    else:
        raise ValueError(f"执行节点数超过上限 {MAX_NODES}")

    return {"result": last_output, "vars": {k: v for k, v in vars.items() if k in executed}}


def _parse(definition: str) -> dict | None:
    """解析 definition JSON，非法/空时返回 None。"""
    if not definition or not definition.strip():
        return None
    try:
        spec = json.loads(definition)
        return spec if isinstance(spec, dict) else None
    except json.JSONDecodeError:
        return None

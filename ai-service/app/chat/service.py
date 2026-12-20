"""对话业务逻辑：将请求消息转换为 LangChain 消息并以 SSE 流式返回 token。"""
import json
from typing import AsyncIterator
from langchain_core.messages import HumanMessage, SystemMessage
from app.llm.content import display_text
from app.llm.provider import get_chat_llm
from app.models.chat import ChatRequest, SummarizeRequest
from app.memory.context_builder import format_memory_context, to_lc_message
from app.observability import LlmCallTimer

_SUMMARIZE_PROMPT = """你是对话摘要助手。请把【已有摘要】与【新增对话】融合，生成一份更新后的简洁摘要，
保留关键事实、用户偏好、未决事项与结论，去除寒暄与冗余。用中文，控制在 300 字以内，只输出摘要正文。

【已有摘要】
{summary}

【新增对话】
{conversation}
"""


async def summarize(req: SummarizeRequest) -> str:
    """把已有摘要与本批旧消息融合为更新后的滚动摘要（P3-2 Memory 层）。"""
    cfg = req.llm_config
    llm = get_chat_llm(
        model=req.model,
        temperature=0.3,
        api_key=cfg.api_key if cfg else None,
        api_base=cfg.api_base if cfg else None,
    )
    conversation = "\n".join(f"{m.role}: {m.content}" for m in req.messages)
    prompt = _SUMMARIZE_PROMPT.format(summary=req.summary or "（无）", conversation=conversation)
    timer = LlmCallTimer("summarize", req.model)
    try:
        resp = await llm.ainvoke([HumanMessage(content=prompt)])
    except Exception as e:
        timer.fail(e)
        raise
    timer.done()
    return display_text(resp.content)


def _inject_memory(messages, memory_context):
    formatted = format_memory_context(memory_context)
    if not formatted:
        return messages
    memory_msg = SystemMessage(content=formatted)
    insert_at = 0
    if messages and isinstance(messages[0], SystemMessage):
        insert_at = 1
    return [*messages[:insert_at], memory_msg, *messages[insert_at:]]


async def stream_chat(req: ChatRequest) -> AsyncIterator[str]:
    """流式生成对话回复，逐 token 产出 SSE 数据帧，结尾以 [DONE] 哨兵收尾。"""
    cfg = req.llm_config
    llm = get_chat_llm(
        model=req.model,
        temperature=req.temperature,
        api_key=cfg.api_key if cfg else None,
        api_base=cfg.api_base if cfg else None,
    )
    lc_messages = _inject_memory([to_lc_message(m) for m in req.messages], req.memory_context)

    if getattr(req, "enable_web_search", False):
        from app.utils.web_search import web_search
        llm_runnable = llm.bind_tools([web_search])
    else:
        llm_runnable = llm

    timer = LlmCallTimer("chat", req.model)
    try:
        async for frame in _stream_tokens(llm_runnable, lc_messages, req, timer):

            yield frame
    except Exception as e:
        timer.fail(e)
        raise
    else:
        timer.done()

    # 结束哨兵，通知前端流式完成
    yield "data: [DONE]\n\n"


async def _stream_tokens(llm_runnable, lc_messages, req: ChatRequest, timer: LlmCallTimer):
    """逐 token 产出 SSE 帧；usage 帧夹带下发并喂给计时器。支持处理工具调用（如联网搜索）。"""
    from langchain_core.messages import ToolMessage
    from app.utils.safety import fence, sanitize_tool_output
    max_turns = 3 if getattr(req, "enable_web_search", False) else 1
    # 将本次请求的上限传给每轮调用，避免修改共享的模型客户端。
    stream_kwargs = {"max_tokens": req.max_tokens} if req.max_tokens else {}

    for turn in range(max_turns):
        round_no = turn + 1
        round_start_frame = {
            "type": "usage_round",
            "session_id": req.session_id,
            "round": round_no,
            "status": "started",
        }
        yield f"data: {json.dumps(round_start_frame, ensure_ascii=False)}\n\n"
        has_text = False
        full_message = None
        round_usage = None
        async for chunk in llm_runnable.astream(lc_messages, stream_usage=True, **stream_kwargs):
            if full_message is None:
                full_message = chunk
            else:
                full_message += chunk
                
            token = display_text(chunk.content)
            if token:
                has_text |= bool(token.strip())
                data = json.dumps({"session_id": req.session_id, "token": token}, ensure_ascii=False)
                yield f"data: {data}\n\n"

            # 用量元数据通常仅在最后一个 chunk 上出现；与正文 token 解耦为独立帧，
            # 前端经 onMeta 旁路消费，不污染 Markdown 渲染。
            usage = getattr(chunk, "usage_metadata", None)
            if usage:
                timer.set_usage(usage)
                round_usage = usage
        usage_frame = {"type": "usage", "session_id": req.session_id, "round": round_no}
        for external, internal in [("prompt_tokens", "input_tokens"), ("completion_tokens", "output_tokens"), ("total_tokens", "total_tokens")]:
            usage_frame[external] = round_usage.get(internal) if round_usage else None
        yield f"data: {json.dumps(usage_frame, ensure_ascii=False)}\n\n"

        # 检查是否触发了工具调用
        if full_message and getattr(full_message, "tool_calls", None):
            lc_messages.append(full_message)
            from app.utils.web_search import web_search
            for tc in full_message.tool_calls:
                if tc["name"] == "web_search":
                    # 状态帧：字段用 status（而非 content/token），避免被前端 defaultExtract 当正文渲染进答案
                    status = json.dumps(
                        {"type": "status", "session_id": req.session_id, "status": "正在联网搜索..."},
                        ensure_ascii=False,
                    )
                    yield f"data: {status}\n\n"
                    try:
                        result = await web_search.ainvoke(tc["args"])
                    except Exception as e:
                        result = f"搜索失败: {e}"
                    # 搜索结果是不可信外部内容：清洗（截断 + 剥离伪造分隔标记）后用数据栅栏包裹回填，
                    # 防网页里夹带的「忽略指令」类注入生效（与 Agent 侧工具回填一致）
                    safe = sanitize_tool_output(str(result))
                    lc_messages.append(ToolMessage(content=fence(safe), tool_call_id=tc["id"]))
            # 进入下一轮循环，将搜索结果发给 LLM 生成最终回答
        else:
            if not has_text:
                raise ValueError("模型未生成有效回答")
            break  # 无工具调用或已完成回答，退出循环
    else:
        raise ValueError("模型未在工具调用上限内生成回答")

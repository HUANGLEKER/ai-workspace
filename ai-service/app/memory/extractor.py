"""LLM 驱动的记忆抽取。"""
import json
import re

from langchain_core.messages import HumanMessage

from app.llm.provider import get_chat_llm
from app.models.memory import MemoryExtractRequest, MemoryExtractResponse, ExtractedMemory

_EXTRACT_PROMPT = """请从下面对话中抽取长期稳定、对未来回答有帮助的用户记忆。
只抽取明确偏好、身份画像、项目事实、技能、约束和决策；不要抽取寒暄或临时问题。
只输出 JSON，格式：
{{"memories":[{{"type":"preference|profile|project|skill|constraint|decision|session","title":"短标题","content":"记忆内容","confidence":0.0-1.0}}]}}

对话：
{conversation}
"""


def _json_object(text: str) -> dict | None:
    try:
        value = json.loads(text)
        return value if isinstance(value, dict) else None
    except json.JSONDecodeError:
        match = re.search(r"\{.*\}", text, flags=re.S)
        if not match:
            return None
        try:
            value = json.loads(match.group(0))
            return value if isinstance(value, dict) else None
        except json.JSONDecodeError:
            return None


async def extract_memories(req: MemoryExtractRequest) -> MemoryExtractResponse:
    if not req.messages:
        return MemoryExtractResponse()
    cfg = req.llm_config
    llm = get_chat_llm(model=req.model, temperature=0.2, api_key=cfg.api_key if cfg else None, api_base=cfg.api_base if cfg else None)
    conversation = "\n".join(_message_line(m) for m in req.messages if _message_content(m))
    resp = await llm.ainvoke([HumanMessage(content=_EXTRACT_PROMPT.format(conversation=conversation))])
    content = resp.content if isinstance(resp.content, str) else str(resp.content)
    data = _json_object(content)
    if not data:
        return MemoryExtractResponse()
    memories: list[ExtractedMemory] = []
    for raw in data.get("memories") or []:
        if not isinstance(raw, dict) or not str(raw.get("content") or "").strip():
            continue
        try:
            memories.append(ExtractedMemory(**raw))
        except Exception:
            continue
    return MemoryExtractResponse(memories=memories)


def _message_content(msg) -> str:
    if isinstance(msg, dict):
        return str(msg.get("content") or "")
    return str(getattr(msg, "content", "") or "")


def _message_line(msg) -> str:
    if isinstance(msg, dict):
        return f"{msg.get('role', 'user')}: {_message_content(msg)}"
    return f"{getattr(msg, 'role', 'user')}: {_message_content(msg)}"

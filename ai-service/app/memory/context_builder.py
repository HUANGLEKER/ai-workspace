"""统一上下文构造器。"""
from langchain_core.messages import AIMessage, BaseMessage, HumanMessage, SystemMessage

from app.models.chat import Message
from app.models.memory import MemoryReference


def format_memory_context(memory_context: list[MemoryReference] | None) -> str:
    if not memory_context:
        return ""
    lines = []
    for i, mem in enumerate(memory_context, start=1):
        title = f"{mem.title}: " if mem.title else ""
        lines.append(f"[记忆{i}] ({mem.memory_type}/{mem.scope_type}) {title}{mem.content}")
    return "以下是与本次任务相关的长期记忆和语义记忆，请在不违背用户当前指令的前提下参考：\n" + "\n".join(lines)


def to_lc_message(msg: Message) -> BaseMessage:
    if msg.role == "assistant":
        return AIMessage(content=msg.content)
    if msg.role == "system":
        return SystemMessage(content=msg.content)
    return HumanMessage(content=msg.content)


def build_chat_context(
    session_system_prompt: str | None = None,
    memory_context: list[MemoryReference] | None = None,
    rolling_summary: str | None = None,
    recent_messages: list[Message] | None = None,
    current_input: str | None = None,
) -> list[BaseMessage]:
    messages: list[BaseMessage] = []
    if session_system_prompt:
        messages.append(SystemMessage(content=session_system_prompt.strip()))
    formatted_memory = format_memory_context(memory_context)
    if formatted_memory:
        messages.append(SystemMessage(content=formatted_memory))
    if rolling_summary:
        messages.append(SystemMessage(content="以下是本次对话早先内容的摘要，供你保持上下文连贯：\n" + rolling_summary))
    messages.extend(to_lc_message(m) for m in (recent_messages or []) if m.content)
    if current_input:
        messages.append(HumanMessage(content=current_input))
    return messages

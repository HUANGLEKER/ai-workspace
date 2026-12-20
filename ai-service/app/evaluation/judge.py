import json
from typing import Literal, overload

from langchain_core.messages import HumanMessage, SystemMessage

from app.llm.content import display_text
from app.llm.provider import get_chat_llm
from app.llm.run_context import normalize_usage

_JUDGE_SYSTEM = """You are an evaluation judge. Score whether the answer satisfies the reference for the question.
Return only JSON: {"score": <number from 0 to 1>, "reason": "<short reason>"}."""


@overload
async def judge_answer(
    question: str,
    reference: str,
    answer: str,
    model: str | None = None,
    api_key: str | None = None,
    api_base: str | None = None,
    with_usage: Literal[False] = False,
) -> tuple[float, str]: ...


@overload
async def judge_answer(
    question: str,
    reference: str,
    answer: str,
    model: str | None = None,
    api_key: str | None = None,
    api_base: str | None = None,
    *,
    with_usage: Literal[True],
) -> tuple[float, str, dict[str, int | None]]: ...


async def judge_answer(
    question: str,
    reference: str,
    answer: str,
    model: str | None = None,
    api_key: str | None = None,
    api_base: str | None = None,
    with_usage: bool = False,
) -> tuple[float, str] | tuple[float, str, dict[str, int | None]]:
    """
    LLM-as-a-judge to evaluate if the answer matches the reference for the question.
    Returns a score (0.0 to 1.0) and a reason string.
    """
    llm = get_chat_llm(model=model, temperature=0.0, api_key=api_key, api_base=api_base)
    prompt = json.dumps(
        {"question": question, "reference": reference, "answer": answer},
        ensure_ascii=False,
    )
    resp = await llm.ainvoke([SystemMessage(content=_JUDGE_SYSTEM), HumanMessage(content=prompt)])
    def result(score, reason):
        return (score, reason, normalize_usage(resp)) if with_usage else (score, reason)
    content = display_text(resp.content)
    if not content.strip():
        raise ValueError("评审模型未生成有效回答")
    try:
        data = json.loads(content)
        score = float(data.get("score", 0))
        return result(max(0.0, min(1.0, score)), str(data.get("reason") or ""))
    except Exception:
        fallback = 1.0 if reference.lower() in answer.lower() else 0.0
        return result(fallback, "Judge response was not valid JSON; used reference containment fallback.")

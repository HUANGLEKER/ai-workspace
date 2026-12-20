import json
import re
import time
from typing import Any, Dict, List, Tuple

from langchain_core.messages import HumanMessage, SystemMessage
from pydantic import BaseModel

from app.llm.content import display_text
from app.agent.service import run_agent
from app.evaluation.judge import judge_answer
from app.evaluation.metrics import calculate_contains_match, calculate_exact_match
from app.llm.provider import get_chat_llm
from app.llm.run_context import normalize_usage, sum_usage
from app.models.agent import AgentRunRequest
from app.models.rag import RagChatRequest
from app.models.workflow import LegacyWorkflowRunRequest
from app.rag.service import stream_rag_chat
from app.workflow.service import run_workflow


class EvalCase(BaseModel):
    id: int
    datasetId: int
    input: str
    expectedOutput: str | None = None
    referenceAnswer: str | None = None
    tags: str | None = None


def _loads(value: Any, default: Any = None) -> Any:
    if value is None or value == "":
        return default
    if isinstance(value, (dict, list)):
        return value
    try:
        return json.loads(value)
    except Exception:
        return value


def _text(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, str):
        return value
    return json.dumps(value, ensure_ascii=False)


def _render_template(template: str, data: Any) -> str:
    if not template:
        return _text(data)
    if not isinstance(data, dict):
        data = {"input": data, "question": _text(data)}

    def repl(match: re.Match[str]) -> str:
        key = match.group(1).strip()
        value = data
        for part in key.split("."):
            if isinstance(value, dict):
                value = value.get(part, "")
            else:
                value = getattr(value, part, "")
        return _text(value)

    return re.sub(r"\{\{\s*([^}]+)\s*\}\}", repl, template)


def _question(case_input: Any) -> str:
    if isinstance(case_input, dict):
        for key in ("question", "input", "query", "task"):
            if case_input.get(key):
                return _text(case_input[key])
    return _text(case_input)


async def _invoke_prompt(case_input: Any, config: Dict[str, Any]) -> tuple[Any, dict[str, Any], dict[str, int] | None]:
    prompt = _render_template(str(config.get("prompt_template") or "{{question}}"), case_input)
    messages = []
    if config.get("system_prompt"):
        messages.append(SystemMessage(content=str(config["system_prompt"])))
    messages.append(HumanMessage(content=prompt))
    llm_config = config.get("llm_config") or {}
    llm = get_chat_llm(
        model=config.get("model"),
        temperature=float(config.get("temperature", 0.0)),
        api_key=llm_config.get("api_key"),
        api_base=llm_config.get("api_base"),
    )
    resp = await llm.ainvoke(messages)
    content = display_text(resp.content)
    if not content.strip():
        raise ValueError("模型未生成有效回答")
    return _loads(content, {"text": content}), {"prompt": prompt}, normalize_usage(resp)


async def _invoke_rag(target_id: int, case_input: Any, config: Dict[str, Any]) -> tuple[Any, dict[str, Any], dict[str, int] | None]:
    answer_parts: list[str] = []
    sources: list[dict[str, Any]] = []
    usages = []
    req = RagChatRequest(
        session_id=str(config.get("session_id") or "eval"),
        kb_id=str(target_id),
        question=_question(case_input),
        top_k=int(config.get("top_k") or 4),
        stream=True,
        temperature=float(config.get("temperature", 0.3)),
        model=config.get("model"),
        enable_web_search=bool(config.get("enable_web_search", False)),
        system_prompt=config.get("system_prompt"),
        active_versions=config.get("active_versions") or {},
        llm_config=config.get("llm_config"),
    )
    async for frame in stream_rag_chat(req):
        if not frame.startswith("data: "):
            continue
        payload = frame[6:].strip()
        if payload == "[DONE]":
            break
        data = _loads(payload, {})
        if not isinstance(data, dict):
            continue
        if data.get("type") == "token":
            answer_parts.append(display_text(data.get("token")))
        elif data.get("type") == "sources":
            sources = data.get("sources") or []
        elif data.get("type") == "usage":
            # SSE 已使用外部字段名，不能按 LangChain 的 usage_metadata 解析。
            usages.append({key: data.get(key) for key in ("prompt_tokens", "completion_tokens", "total_tokens")})
    answer = "".join(answer_parts)
    if not answer.strip():
        raise ValueError("检索问答未生成有效回答")
    cited = [s for s in sources if s.get("cited")]
    meta = {
        "sources": sources,
        "context_precision": len(cited) / len(sources) if sources else 0.0,
        "citation_accuracy": 1.0 if cited else (0.0 if sources else None),
    }
    usage = sum_usage(usages) if usages else None
    return {"answer": answer, "sources": sources}, meta, usage if usage and any(v is not None for v in usage.values()) else None


async def _invoke_agent(target_id: int, case_input: Any, config: Dict[str, Any]) -> tuple[Any, dict[str, Any], dict[str, int] | None]:
    req = AgentRunRequest(
        session_id=str(config.get("session_id") or "eval"),
        input=_question(case_input),
        tools=config.get("tools") or [],
        mcp_servers=config.get("mcp_servers") or [],
        system_prompt=config.get("system_prompt"),
        model=config.get("model"),
        llm_config=config.get("llm_config"),
    )
    res = await run_agent(req)
    if not res.output.strip():
        raise ValueError("Agent 未生成有效答案")
    tool_steps = [s for s in res.steps if s.get("type") == "tool_call"]
    return res.model_dump(), {
        "success_rate": 1.0 if res.output else 0.0,
        "step_count": len(res.steps),
        "tool_call_accuracy": 1.0 if tool_steps or not config.get("expected_tool") else 0.0,
    }, res.token_usage


async def _invoke_workflow(target_id: int, case_input: Any, config: Dict[str, Any]) -> tuple[Any, dict[str, Any], dict[str, int] | None]:
    req = LegacyWorkflowRunRequest(
        workflow_id=str(target_id),
        session_id=str(config.get("session_id") or "eval"),
        inputs=case_input if isinstance(case_input, dict) else {"input": case_input},
        model=config.get("model"),
        definition=config.get("definition"),
        resources=config.get("resources") or {},
        llm_config=config.get("llm_config"),
    )
    res = await run_workflow(req)
    if res.status != "completed":
        raise TargetFailure(str(res.outputs.get("error") or "Workflow failed"), res.token_usage, res.model_dump())
    return res.model_dump(), {
        "run_success_rate": 1.0 if res.status == "completed" else 0.0,
        "node_failure_rate": 0.0 if res.status == "completed" else 1.0,
    }, res.token_usage


class TargetFailure(RuntimeError):
    def __init__(self, message, usage, output):
        super().__init__(message)
        self.usage, self.output = usage, output


def _extract_answer_text(target_type: str, output_data: Any) -> str:
    if target_type == "rag" and isinstance(output_data, dict) and "answer" in output_data:
        return _text(output_data.get("answer"))
    return _text(output_data)


def _select_exact_match_actual(target_type: str, output_data: Any, expected: Any) -> Any:
    if target_type == "rag" and isinstance(output_data, dict) and "answer" in output_data:
        if isinstance(expected, dict) and set(expected.keys()) <= {"answer", "sources"}:
            if "sources" in expected:
                return output_data
            if "answer" in expected:
                return {"answer": output_data.get("answer")}
        return output_data.get("answer")
    return output_data


async def _invoke_target(target_type: str, target_id: int, case_input: Any, config: Dict[str, Any]):
    if target_type == "prompt":
        return await _invoke_prompt(case_input, config)
    if target_type == "rag":
        return await _invoke_rag(target_id, case_input, config)
    if target_type == "agent":
        return await _invoke_agent(target_id, case_input, config)
    if target_type == "workflow":
        return await _invoke_workflow(target_id, case_input, config)
    raise ValueError(f"unsupported target_type: {target_type}")

async def run_evaluation_experiment(
    experiment_id: int,
    target_type: str,
    target_id: int,
    config: Dict[str, Any],
    cases: List[EvalCase]
) -> Tuple[Dict[str, Any], List[Dict[str, Any]]]:
    """
    Run an evaluation experiment on a dataset against a specific target.
    Target types: 'prompt', 'rag', 'agent', 'workflow'
    """
    results = []
    total_latency = 0
    all_usage = []
    all_judge_usage = []
    total_score = 0.0
    successful_cases = 0

    for case in cases:
        start_time = time.time()
        output_data = {}
        metrics_data = {}
        error_msg = ""
        score = 0.0
        token_usage = None
        judge_usage = None if case.referenceAnswer else {"prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0}

        try:
            case_input = _loads(case.input, {})
            output_data, target_metrics, token_usage = await _invoke_target(target_type, target_id, case_input, config)
            latency_ms = int((time.time() - start_time) * 1000)

            expected = _loads(case.expectedOutput, None)
            if case.referenceAnswer:
                judge_cfg = config.get("judge_llm_config") or {}
                eval_score, reason, judge_usage = await judge_answer(
                    question=_text(case_input),
                    reference=case.referenceAnswer,
                    answer=_extract_answer_text(target_type, output_data),
                    model=config.get("judge_model"),
                    api_key=judge_cfg.get("api_key"), api_base=judge_cfg.get("api_base"), with_usage=True,
                )
                score = eval_score
                metrics_data["judge_reason"] = reason
                metrics_data["judge_score"] = eval_score
            elif expected is not None:
                score = calculate_exact_match(
                    _select_exact_match_actual(target_type, output_data, expected),
                    expected,
                )
                metrics_data["exact_match"] = score
            else:
                score = calculate_contains_match(
                    _extract_answer_text(target_type, output_data),
                    _question(case_input),
                )
                metrics_data["contains_input"] = score

            metrics_data.update(target_metrics)

            total_score += score
            successful_cases += 1
            
        except Exception as e:
            error_msg = str(e)
            if isinstance(e, TargetFailure):
                token_usage, output_data = e.usage, e.output
            latency_ms = int((time.time() - start_time) * 1000)

        total_latency += latency_ms
        all_usage.append(token_usage)
        all_judge_usage.append(judge_usage)

        metrics_data["judge_token_usage"] = judge_usage
        results.append({
            "caseId": case.id,
            "output": output_data,
            "metrics": metrics_data,
            "score": score,
            "errorMsg": error_msg,
            "latencyMs": latency_ms,
            "tokenUsage": token_usage,
            "judgeTokenUsage": judge_usage
        })

    target_totals = sum_usage(all_usage)
    judge_totals = sum_usage(all_judge_usage)
    summary = {
        "total_cases": len(cases),
        "successful_cases": successful_cases,
        "average_score": total_score / len(cases) if cases else 0,
        "average_latency_ms": total_latency / len(cases) if len(cases) > 0 else 0,
        "total_tokens": target_totals["total_tokens"] if target_totals is not None else None,
        "judge_total_tokens": judge_totals["total_tokens"] if judge_totals is not None else None,
        "usage_complete": all(u and None not in u.values() for u in (target_totals, judge_totals)),
        "target_type": target_type,
        "target_id": target_id,
    }

    return summary, results

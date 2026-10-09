"""工作流业务逻辑：委托 engine 执行画布定义或可靠 checkpoint operation。"""
from app.llm.run_context import run_context, sum_usage
from app.models.workflow import (
    LegacyWorkflowRunRequest,
    LegacyWorkflowRunResponse,
    WorkflowRunRequest,
    WorkflowRunResponse,
    WorkflowRuntimeError,
)
from app.workflow.engine import WorkflowExecutionError, run_definition, run_reliable_definition, resources_context


async def _run_workflow(
    req: WorkflowRunRequest | LegacyWorkflowRunRequest,
) -> WorkflowRunResponse | LegacyWorkflowRunResponse:
    """执行可靠 operation；迁移期间兼容旧同步运行请求。"""
    if isinstance(req, LegacyWorkflowRunRequest):
        try:
            with run_context(req.llm_config) as usage:
                outputs = await run_definition(
                    req.definition or "", req.inputs, req.model, req.memory_context
                )
            return LegacyWorkflowRunResponse(
                session_id=req.session_id,
                workflow_id=req.workflow_id,
                outputs=outputs,
                status="completed",
                token_usage=sum_usage(usage),
            )
        except Exception as exc:
            return LegacyWorkflowRunResponse(
                session_id=req.session_id,
                workflow_id=req.workflow_id,
                outputs={"error": str(exc)},
                status="failed",
                token_usage=None,
            )

    try:
        return await run_reliable_definition(req)
    except WorkflowExecutionError as exc:
        return WorkflowRunResponse(
            status="FAILED",
            checkpoint=req.checkpoint,
            error=WorkflowRuntimeError(
                code=exc.code,
                message=str(exc),
                retryable=exc.retryable,
                side_effect=exc.side_effect,
                node_id=exc.node_id,
            ),
        )
    except Exception as exc:
        return WorkflowRunResponse(
            status="FAILED",
            checkpoint=req.checkpoint,
            error=WorkflowRuntimeError(
                code="RUNTIME_ERROR",
                message=str(exc),
            ),
        )


async def run_workflow(req):
    token = resources_context.set(req.resources)
    try:
        with run_context(req.llm_config):
            return await _run_workflow(req)
    finally:
        resources_context.reset(token)

"""工作流路由：暴露可靠 operation 入口，并在迁移期间兼容旧请求。"""
from fastapi import APIRouter

from app.models.workflow import LegacyWorkflowRunRequest, WorkflowRunRequest
from app.utils.response import Result
from app.workflow.service import run_workflow

router = APIRouter(prefix="/workflow", tags=["Workflow"])


@router.post("/run", response_model=Result)
async def run(req: WorkflowRunRequest | LegacyWorkflowRunRequest):
    """执行一个工作流 operation 并以统一包装返回结构化结果。"""
    result = await run_workflow(req)
    return Result.ok(data=result.model_dump(mode="json"))

"""工作流运行相关的数据模型。"""
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

from app.models.memory import MemoryReference


class WorkflowCheckpoint(BaseModel):
    """由 Gateway 持久化并在下一次 operation 中回传的运行检查点。"""

    next_node_id: str | None = None
    variables: dict[str, Any] = Field(default_factory=dict)
    completed_nodes: list[str] = Field(default_factory=list)
    resume_input: dict[str, Any] = Field(default_factory=dict)
    prepared_actions: list[str] = Field(default_factory=list)


class WorkflowRunRequest(BaseModel):
    """可靠工作流 operation 的执行请求。"""

    model_config = ConfigDict(extra="forbid")

    workflow_id: str
    run_id: str
    operation_id: str
    generation: int
    fencing_token: int
    definition_hash: str
    definition_snapshot: str | None = None
    definition: dict[str, Any]
    inputs: dict[str, Any] = Field(default_factory=dict)
    checkpoint: WorkflowCheckpoint = Field(default_factory=WorkflowCheckpoint)
    resources: dict[str, dict[str, Any]] = Field(default_factory=dict)
    model: str | None = None
    llm_config: dict[str, str] | None = None
    memory_context: list[MemoryReference] = Field(default_factory=list)


class LegacyWorkflowRunRequest(BaseModel):
    """迁移期间供旧 Gateway 和 Evaluation 使用的同步运行请求。"""

    model_config = ConfigDict(extra="forbid")

    workflow_id: str
    session_id: str
    inputs: dict[str, Any] = Field(default_factory=dict)
    resources: dict[str, dict[str, Any]] = Field(default_factory=dict)
    model: str | None = None
    definition: str | None = None
    llm_config: dict[str, str] | None = None
    memory_context: list[MemoryReference] = Field(default_factory=list)


class WorkflowStepResult(BaseModel):
    node_id: str
    node_type: str
    attempt: int = 1
    input_hash: str = ""
    output: Any = None
    action_key: str = ""
    capability: str = "PURE"
    side_effect_status: str = "NONE"
    status: str = "SUCCEEDED"
    error: str = ""


class WorkflowRuntimeError(BaseModel):
    code: str
    message: str
    retryable: bool = False
    side_effect: Literal["NONE", "CONFIRMED", "UNKNOWN"] = "NONE"
    node_id: str | None = None


class WorkflowApprovalResult(BaseModel):
    node_id: str
    approver_id: int
    message: str = ""


class WorkflowRunResponse(BaseModel):
    """可靠工作流 operation 的结构化执行结果。"""

    status: Literal[
        "CHECKPOINTED",
        "WAITING",
        "APPROVAL_REQUIRED",
        "SUCCEEDED",
        "FAILED",
        "UNKNOWN",
    ]
    checkpoint: WorkflowCheckpoint = Field(default_factory=WorkflowCheckpoint)
    steps: list[WorkflowStepResult] = Field(default_factory=list)
    output: Any = None
    error: WorkflowRuntimeError | None = None
    wake_at: datetime | None = None
    approval: WorkflowApprovalResult | None = None


class LegacyWorkflowRunResponse(BaseModel):
    """旧同步入口的响应；在 Gateway 完成异步迁移前保持兼容。"""

    session_id: str
    workflow_id: str
    outputs: dict[str, Any] = Field(default_factory=dict)
    status: str
    token_usage: dict[str, int | None] | None = None

"""Agent 运行相关的数据模型。"""
from pydantic import BaseModel
from typing import Any, Optional
from app.models.memory import MemoryReference
from app.models.memory import LlmConfig


class HttpToolSpec(BaseModel):
    """Agent 可调用的 HTTP 工具规格，由 Spring Boot 从工具中心解析得到。"""
    name: str
    description: str = ""
    endpoint: str
    # config 结构：{"method": "GET|POST", "params": [{"name","type","description","required"}], "headers": {...}}
    config: dict[str, Any] = {}


class McpServerSpec(BaseModel):
    """运行时加载其工具的 MCP 服务器规格（sse / stdio）。"""
    name: str
    transport: str = "sse"
    # sse 字段
    url: str = ""
    headers: dict[str, str] = {}
    # stdio 字段（仅管理员注册，由 Go 侧 gate）：command 启动命令，args 参数，env 环境变量
    command: str = ""
    args: list[str] = []
    env: dict[str, str] = {}


class AgentRunRequest(BaseModel):
    """Agent 运行请求体。"""
    session_id: str
    input: str                              # 用户输入
    tools: list[HttpToolSpec] = []          # 可用的 HTTP 工具
    mcp_servers: list[McpServerSpec] = []   # 可用的 MCP 服务器
    system_prompt: Optional[str] = None     # 系统提示
    model: Optional[str] = None
    llm_config: Optional[LlmConfig] = None
    memory_context: list[MemoryReference] = []


class AgentRunResponse(BaseModel):
    """Agent 运行响应体。"""
    session_id: str
    output: str                             # 最终答案
    steps: list[dict[str, Any]] = []        # 执行轨迹（思考/工具调用/结果）
    token_usage: Optional[dict[str, int]] = None


class AgentTeamRunRequest(BaseModel):
    """Agent Team 运行请求体，由 Go 后端组装团队配置后传入。"""
    run_id: int
    team_id: int
    input: str
    routing_mode: str = "supervisor"
    config: dict[str, Any] = {}


class AgentTeamRunStep(BaseModel):
    """Agent Team 单步轨迹，字段名按 Go 侧 snake_case 契约输出。"""
    step_no: int
    agent_id: Optional[int] = None
    step_type: str = "agent"
    input: dict[str, Any] = {}
    output: dict[str, Any] = {}
    status: str = "SUCCESS"
    latency_ms: int = 0
    token_usage: Optional[dict[str, Any]] = None
    error_msg: str = ""


class AgentTeamRunResponse(BaseModel):
    """Agent Team 运行响应体。"""
    run_id: int
    output: str
    steps: list[AgentTeamRunStep] = []
    status: str = "SUCCESS"
    error_msg: str = ""

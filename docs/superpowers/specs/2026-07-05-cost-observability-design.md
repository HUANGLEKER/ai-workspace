# Cost Observability 基础版设计

## 目标

为 AI Workspace v2.0 增加 LLM 调用日志与成本观测基础设施，先建立可持久化、可查询、可聚合的数据闭环，后续 Chat、RAG、Agent、Workflow 只需在调用点接入记录能力。

## 范围

- 新增 `llm_call_log` 表记录每次 LLM 调用的用户、模块、模型、token、延迟、成本、状态、request_id 和 trace_id。
- 新增 `model_price` 表维护模型输入/输出单价，用于按 token 估算成本。
- 新增后端观测服务，支持记录调用、分页查询用户调用日志、按日期/模型/模块聚合成本。
- 新增前端 Observability 页面入口与 API 封装，展示基础指标和调用日志。

## 非目标

- 本轮不接入所有真实 LLM 调用点。
- 本轮不实现审计日志、配额、模型排名或 Prometheus/Grafana。
- FastAPI 不直连 MySQL，保持 Go 后端为唯一持久化入口。

## 架构

Go 后端新增 Observability 模块，管理 `llm_call_log` 与 `model_price`。AI 服务或 Go 侧业务调用完成后，可通过 service 方法提交调用记录。成本计算使用 `model_price`，未配置价格时成本为 0。前端通过 `/api/observability/*` 查询当前用户数据；管理员后续可扩展全量视角。

## 测试

- 后端 service 测试覆盖：成本计算、用户隔离分页、维度聚合、缺省价格回退。
- 前端 API 契约测试覆盖：调用日志分页、聚合、价格列表路径。
- 最终运行 Go 与前端相关测试，并同步根文档和子项目文档。

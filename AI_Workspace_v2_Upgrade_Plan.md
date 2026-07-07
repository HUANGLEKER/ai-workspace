# AI Workspace v2.0 功能提升与架构升级计划

> 基于当前项目文档整理。当前系统已经完成 AI Workspace v1.0：Chat、知识库、RAG、Prompt、Agent、Workflow、MCP、Tool、File、Dashboard、Monitor、RBAC、多模型路由、Hybrid Search、Docker Compose 部署等核心能力。v2.0 的重点不应是继续堆页面，而是增强“记忆、自动化、评测、平台化、可观测、成本治理”。

---

## 目录

- [1. 当前系统基线](#1-当前系统基线)
- [2. v2.0 总体目标](#2-v20-总体目标)
- [3. 总体架构升级](#3-总体架构升级)
- [4. Sprint 路线图](#4-sprint-路线图)
- [5. Sprint 11：Memory Center](#5-sprint-11memory-center)
- [6. Sprint 12：Multi-Agent 与 Agent Marketplace](#6-sprint-12multi-agent-与-agent-marketplace)
- [7. Sprint 13：Workflow 2.0 Runtime](#7-sprint-13workflow-20-runtime)
- [8. Sprint 14：Enterprise RAG](#8-sprint-14enterprise-rag)
- [9. Sprint 15：Evaluation Center](#9-sprint-15evaluation-center)
- [10. Sprint 16：Plugin / Webhook / SDK 平台化](#10-sprint-16plugin--webhook--sdk-平台化)
- [11. Sprint 17：Observability、Audit 与 Cost Center](#11-sprint-17observabilityaudit-与-cost-center)
- [12. 数据库升级计划](#12-数据库升级计划)
- [13. API 升级计划](#13-api-升级计划)
- [14. 前端升级计划](#14-前端升级计划)
- [15. AI 服务升级计划](#15-ai-服务升级计划)
- [16. 后端升级计划](#16-后端升级计划)
- [17. DevOps 与部署升级](#17-devops-与部署升级)
- [18. 测试与验收标准](#18-测试与验收标准)
- [19. 风险与控制措施](#19-风险与控制措施)
- [20. 推荐实施顺序](#20-推荐实施顺序)

---

## 1. 当前系统基线

### 1.1 已具备能力

当前 AI Workspace v1.0 已具备以下基础能力：

| 分类 | 已有能力 |
|---|---|
| 对话 | Chat SSE 流式、多模型路由、会话管理、滚动摘要 |
| 知识库 | 文件上传、文档解析、Embedding、ChromaDB 向量索引、MeiliSearch 关键词索引 |
| RAG | Hybrid Search、RRF 融合、可选 rerank、sources 帧、RAG 会话持久化 |
| 自动化 | Agent、Workflow、Cron Job |
| 扩展 | Prompt Center、Tool Center、MCP Server Registry |
| 权限 | JWT、RBAC、资源归属隔离、防 IDOR |
| 存储 | MySQL、Redis、MinIO、ChromaDB、MeiliSearch |
| 运维 | Docker Compose、健康检查、系统监控、OpenTelemetry 基础链路追踪 |
| 前端 | Vue3、TypeScript、TailwindCSS 4、Radix Vue、Pinia、Vue Router、Vue Flow |

### 1.2 当前架构

```text
Vue3 Web
  ↓
Go/Gin Backend
  ↓
FastAPI AI Service
  ↓
Redis / ChromaDB / MeiliSearch / MinIO / External LLM
```

当前架构职责划分是正确的：

- Go 后端负责 Auth、RBAC、业务逻辑、资源归属、MySQL。
- FastAPI 负责所有 LLM 交互、RAG、Embedding、Agent、Workflow。
- 前端统一通过 `/api` 访问 Go 后端。
- RAG 使用 ChromaDB + MeiliSearch + RRF + rerank。

### 1.3 当前主要短板

| 短板 | 影响 |
|---|---|
| 缺少 Memory Center | Chat、Agent、Workflow 之间无法共享长期上下文 |
| Agent 仍是单体运行 | 复杂任务无法拆解、协作、评审、自动修复 |
| Workflow Runtime 偏轻量 | 不支持持久化运行、重试、审批、等待、事件触发 |
| RAG 缺少企业级能力 | OCR、表格问答、Graph RAG、精确引用不足 |
| 缺少 Evaluation | Prompt、RAG、Agent 质量不可量化 |
| 成本与调用观测不足 | Token、Latency、Cost、Error Rate 缺少统一治理 |
| 插件生态不足 | Tool/MCP 已有雏形，但缺少 Plugin SDK、Webhook、外部集成 |

---

## 2. v2.0 总体目标

### 2.1 产品目标

将 AI Workspace 从“个人 AI 工具集合”升级为：

```text
个人 / 小团队 AI Operating System
```

核心目标：

1. **有记忆**：系统可以长期理解用户、项目、偏好、历史任务。
2. **会协作**：多个 Agent 可以拆分任务、执行、评审、修复。
3. **可编排**：Workflow 支持条件、循环、并行、等待、人工审批、事件触发。
4. **可评测**：RAG、Prompt、Agent、Workflow 的效果可以量化对比。
5. **可扩展**：通过 Plugin、Webhook、SDK 与外部系统集成。
6. **可治理**：成本、Token、延迟、错误、审计、权限全部可观测。

### 2.2 技术目标

| 目标 | 说明 |
|---|---|
| 模块解耦 | 将 Memory、Evaluation、Workflow Runtime 从 AI Service 中逐步解耦 |
| 强契约 | 前后端 API、SSE、内部服务接口均建立契约测试 |
| 有界上下文 | Chat、RAG、Agent、Workflow 都使用统一 Context Builder |
| 可恢复执行 | Workflow 和 Agent 支持 Run、Step、Checkpoint |
| 可观测 | 每一次 LLM 调用都记录 usage、latency、cost、trace_id |
| 可回归 | 建立 RAG/Agent/Prompt Evaluation Dataset |

---

## 3. 总体架构升级

### 3.1 建议目标架构

```text
                         Browser
                            │
                            ▼
                     Vue3 Frontend
                            │
                            ▼
                    Go API Gateway
          Auth / RBAC / Ownership / REST / SSE Proxy
                            │
        ┌───────────────────┼───────────────────┐
        │                   │                   │
        ▼                   ▼                   ▼
  FastAPI AI Service   Memory Service    Evaluation Service
  Chat / RAG / Agent   Memory Extract    Dataset / Metrics
  LLM Provider         Semantic Recall    Regression Eval
        │                   │                   │
        └──────────────┬────┴──────────────┬────┘
                       ▼                   ▼
             Workflow Runtime        Observability Pipeline
             Run / Step / Retry      Token / Cost / Trace
                       │                   │
                       ▼                   ▼
      MySQL / Redis / MinIO / ChromaDB / MeiliSearch / Optional Graph DB
```

### 3.2 服务拆分原则

短期不建议立刻拆成多个仓库。建议仍保留 monorepo，但在代码结构上先隔离模块边界。

| 服务 | 短期实现 | 中期演进 |
|---|---|---|
| Go Backend | 继续作为唯一外部 API 层 | 保持 API Gateway + 业务资源层 |
| FastAPI AI Service | 保留 Chat/RAG/Agent/Embedding | 收敛为 LLM Runtime 与 AI Orchestrator |
| Memory Service | 初期可在 FastAPI 内单独模块 | 后续独立服务，提供 `/memory/*` 内部接口 |
| Evaluation Service | 初期可在 FastAPI 内单独模块 | 后续独立异步评测服务 |
| Workflow Runtime | 初期增强现有 workflow engine | 后续独立长任务执行器 |
| Observability | 初期落 MySQL + trace_id | 后续接入 Prometheus/Grafana/Tempo |

### 3.3 不建议的方向

| 不建议 | 原因 |
|---|---|
| 继续增加 CRUD 页面 | v1.0 已经有足够模块，继续堆页面边际收益低 |
| 让 Go 后端直接调用 LLM | 破坏当前分层铁律，增加密钥和调用治理复杂度 |
| 让 FastAPI 直接读 MySQL | 破坏资源归属与 RBAC 边界 |
| 立即引入 Kubernetes | 当前阶段 Docker Compose 足够，K8s 会增加运维复杂度 |
| 过早微服务化 | 当前瓶颈是能力闭环，不是服务数量 |

---

## 4. Sprint 路线图

| Sprint | 主题 | 优先级 | 预计周期 | 核心产出 |
|---|---:|---:|---:|---|
| Sprint 11 | Memory Center | P0 | 2 周 | 长期记忆、语义记忆、会话记忆、Context Builder |
| Sprint 12 | Multi-Agent + Agent Marketplace | P0 | 2~3 周 | Agent Team、角色模板、执行轨迹、模板市场 |
| Sprint 13 | Workflow 2.0 Runtime | P0 | 3 周 | 条件、循环、并行、重试、等待、审批、Checkpoint |
| Sprint 14 | Enterprise RAG | P1 | 3 周 | OCR、表格 QA、Graph RAG、精确引用、Context Compression |
| Sprint 15 | Evaluation Center | P1 | 2 周 | Dataset、Prompt Eval、RAG Eval、Agent Eval、回归报告 |
| Sprint 16 | Plugin / Webhook / SDK | P1 | 2~3 周 | Plugin Manifest、Webhook、SDK、外部触发 |
| Sprint 17 | Observability / Audit / Cost | P1 | 2 周 | Token、Cost、Latency、Error、审计日志、模型排名 |

---

## 5. Sprint 11：Memory Center

### 5.1 目标

实现跨 Chat、RAG、Agent、Workflow 的统一记忆系统。

```text
User Input
  ↓
Memory Extractor
  ↓
Memory Store
  ↓
Semantic Recall
  ↓
Context Builder
  ↓
LLM / Agent / Workflow
```

### 5.2 功能范围

#### 5.2.1 Long-term Memory

记录长期稳定信息：

| 类型 | 示例 |
|---|---|
| preference | 用户偏好 Python 优先、中文回答、技术术语保留 English |
| profile | 用户是软件开发工程师 |
| project | 当前项目为 AI Workspace |
| skill | 用户熟悉 Go、Python、Vue |
| constraint | 不希望引入 Java 后端 |
| decision | v2.0 优先做 Memory 和 Workflow Runtime |

#### 5.2.2 Session Memory

用于保存一次会话或一次任务运行中的上下文：

- Chat session memory
- RAG session memory
- Agent run memory
- Workflow run memory
- 临时变量
- 中间结果
- 工具调用结果
- 用户确认状态

#### 5.2.3 Semantic Memory

将历史会话、项目决策、Agent 输出摘要向量化，支持语义召回。

典型场景：

```text
用户：继续上次的 Workflow 方案
系统：自动召回最近关于 Workflow 2.0 的设计与决策
```

### 5.3 后端设计

#### 新增表

```sql
CREATE TABLE memory_item (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT NOT NULL,
  memory_type VARCHAR(32) NOT NULL,
  scope_type VARCHAR(32) NOT NULL,
  scope_id BIGINT NULL,
  title VARCHAR(255) NULL,
  content TEXT NOT NULL,
  source_type VARCHAR(32) NULL,
  source_id BIGINT NULL,
  confidence DECIMAL(5,4) DEFAULT 1.0000,
  status TINYINT DEFAULT 1,
  create_time DATETIME,
  update_time DATETIME,
  deleted BIGINT DEFAULT 0,
  INDEX idx_user_type (user_id, memory_type, deleted),
  INDEX idx_scope (scope_type, scope_id, deleted)
);

CREATE TABLE memory_embedding_task (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  memory_id BIGINT NOT NULL,
  task_status VARCHAR(32) NOT NULL,
  error_msg TEXT NULL,
  create_time DATETIME,
  update_time DATETIME
);
```

#### 新增 API

```text
GET    /api/memory/page
GET    /api/memory/:id
POST   /api/memory/add
PUT    /api/memory/:id
DELETE /api/memory/:id
POST   /api/memory/extract
POST   /api/memory/search
POST   /api/memory/:id/disable
```

#### 内部 FastAPI 接口

```text
POST /memory/extract
POST /memory/search
POST /memory/build
DELETE /memory/delete
```

### 5.4 AI 服务设计

#### Memory Extractor

输入：

```json
{
  "user_id": 1,
  "session_id": 1001,
  "messages": [
    {"role": "user", "content": "以后技术问题优先给 Python 代码"}
  ]
}
```

输出：

```json
{
  "memories": [
    {
      "type": "preference",
      "content": "技术问题优先使用 Python 给出代码。",
      "confidence": 0.95
    }
  ]
}
```

#### Context Builder

统一负责构造上下文：

```text
System Prompt
+ Session System Prompt
+ Long-term Memory
+ Semantic Memory
+ Rolling Summary
+ Recent Messages
+ Retrieved Sources
```

### 5.5 前端设计

新增页面：

```text
Memory Center
  ├── All Memories
  ├── Preferences
  ├── Project Memories
  ├── Session Memories
  └── Disabled Memories
```

Chat/RAG 页面新增：

- “使用记忆”开关
- “本次回答引用的记忆”面板
- “从这段对话生成记忆”按钮

### 5.6 验收标准

| 验收项 | 标准 |
|---|---|
| 记忆抽取 | 对明确偏好可生成 memory_item |
| 语义召回 | 相似问题能召回历史记忆 |
| 用户隔离 | A 用户不能访问 B 用户 memory |
| 可关闭 | 用户可禁用单条记忆 |
| 可追溯 | memory 记录 source_type/source_id |
| 测试 | Go service/repository 测试 + FastAPI extractor 单测 + 前端 API 契约测试 |

---

## 6. Sprint 12：Multi-Agent 与 Agent Marketplace

### 6.1 目标

将单 Agent 升级为 Agent Team。

```text
Supervisor
  ├── Planner
  ├── Researcher
  ├── Coder
  ├── Reviewer
  ├── Tester
  └── Summarizer
```

### 6.2 功能范围

#### 6.2.1 Agent Role

每个 Agent 有明确角色：

| Role | 职责 |
|---|---|
| Supervisor | 控制任务流，决定下一步调用哪个 Agent |
| Planner | 拆解任务，生成执行计划 |
| Researcher | 检索知识库、Web、文件 |
| Coder | 生成代码或修改建议 |
| Reviewer | 代码审查、风险检查 |
| Tester | 生成测试、执行测试计划 |
| Summarizer | 输出最终结果 |

#### 6.2.2 Agent Team

新增 Agent Team 配置：

```json
{
  "name": "Code Review Team",
  "agents": ["planner", "coder", "reviewer", "tester"],
  "routing_mode": "supervisor",
  "max_steps": 20,
  "stop_condition": "final_answer"
}
```

#### 6.2.3 Agent Marketplace

支持预置模板：

- Python Expert
- Java Expert
- SQL Expert
- RAG Expert
- Security Reviewer
- Product Manager
- Architecture Designer
- Technical Writer

### 6.3 数据库设计

```sql
CREATE TABLE agent_template (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(128) NOT NULL,
  description TEXT,
  role VARCHAR(64) NOT NULL,
  system_prompt TEXT NOT NULL,
  default_tools JSON NULL,
  visibility VARCHAR(32) DEFAULT 'system',
  create_by BIGINT NULL,
  create_time DATETIME,
  update_time DATETIME,
  deleted BIGINT DEFAULT 0
);

CREATE TABLE agent_team (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(128) NOT NULL,
  description TEXT,
  routing_mode VARCHAR(32) NOT NULL,
  config JSON NOT NULL,
  create_by BIGINT NOT NULL,
  create_time DATETIME,
  update_time DATETIME,
  deleted BIGINT DEFAULT 0
);

CREATE TABLE agent_run_step (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  run_id BIGINT NOT NULL,
  agent_id BIGINT NULL,
  step_no INT NOT NULL,
  step_type VARCHAR(32),
  input JSON,
  output JSON,
  status VARCHAR(32),
  latency_ms BIGINT,
  token_usage JSON,
  error_msg TEXT,
  create_time DATETIME
);
```

### 6.4 API 设计

```text
GET    /api/agent/template/list
POST   /api/agent/template/import
GET    /api/agent/team/page
GET    /api/agent/team/:id
POST   /api/agent/team/add
PUT    /api/agent/team/:id
DELETE /api/agent/team/:id
POST   /api/agent/team/:id/run
POST   /api/agent/team/:id/run/stream
GET    /api/agent/run/:id/steps
```

### 6.5 FastAPI 实现

新增 LangGraph 图：

```text
start
  ↓
supervisor
  ├── planner
  ├── researcher
  ├── coder
  ├── reviewer
  ├── tester
  └── final
```

需要实现：

- max_steps 防无限循环
- step trace
- tool call trace
- error recovery
- final answer extraction
- SSE status 帧

### 6.6 验收标准

| 验收项 | 标准 |
|---|---|
| 多 Agent 协作 | 一个任务可经过 Planner → Coder → Reviewer |
| 执行轨迹 | 每一步可在前端查看 |
| 模板导入 | 可从 Agent Marketplace 创建个人 Agent |
| 失败保护 | 超过 max_steps 自动终止 |
| SSE | 前端可实时看到 Agent 当前阶段 |

---

## 7. Sprint 13：Workflow 2.0 Runtime

### 7.1 目标

将 Workflow 从“同步执行画布”升级为“可恢复、可观察、可编排的自动化运行时”。

### 7.2 新增节点类型

| 节点 | 说明 |
|---|---|
| condition | if / else 判断 |
| switch | 多分支路由 |
| loop | for / while 循环 |
| parallel | 并行执行多个分支 |
| join | 合并并行分支结果 |
| retry | 失败重试 |
| wait | 等待时间或事件 |
| approval | 人工审批 |
| webhook | 发送 HTTP 回调 |
| memory | 读写 Memory Center |
| rag | 调用知识库检索 |
| agent | 调用 Agent 或 Agent Team |
| transform | JSON 数据转换 |
| code | 受限 Python 表达式或脚本执行 |

### 7.3 Workflow Run 模型

```text
workflow_definition
  ↓
workflow_run
  ↓
workflow_run_step
  ↓
checkpoint
```

### 7.4 数据库设计

```sql
CREATE TABLE workflow_run (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  workflow_id BIGINT NOT NULL,
  user_id BIGINT NOT NULL,
  status VARCHAR(32) NOT NULL,
  input JSON NULL,
  output JSON NULL,
  current_node_id VARCHAR(128) NULL,
  error_msg TEXT NULL,
  start_time DATETIME,
  end_time DATETIME,
  create_time DATETIME,
  update_time DATETIME,
  deleted BIGINT DEFAULT 0
);

CREATE TABLE workflow_run_step (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  run_id BIGINT NOT NULL,
  node_id VARCHAR(128) NOT NULL,
  node_type VARCHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL,
  input JSON NULL,
  output JSON NULL,
  retry_count INT DEFAULT 0,
  error_msg TEXT NULL,
  start_time DATETIME,
  end_time DATETIME,
  create_time DATETIME,
  update_time DATETIME
);

CREATE TABLE workflow_approval (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  run_id BIGINT NOT NULL,
  node_id VARCHAR(128) NOT NULL,
  approver_id BIGINT NOT NULL,
  status VARCHAR(32) NOT NULL,
  comment TEXT NULL,
  create_time DATETIME,
  update_time DATETIME
);
```

### 7.5 API 设计

```text
POST   /api/workflow/:id/run
POST   /api/workflow/:id/run/stream
GET    /api/workflow/run/page
GET    /api/workflow/run/:id
GET    /api/workflow/run/:id/steps
POST   /api/workflow/run/:id/cancel
POST   /api/workflow/run/:id/retry
POST   /api/workflow/approval/:id/approve
POST   /api/workflow/approval/:id/reject
```

### 7.6 Runtime 设计

#### 状态机

```text
PENDING
  ↓
RUNNING
  ├── WAITING
  ├── APPROVAL_REQUIRED
  ├── SUCCESS
  ├── FAILED
  └── CANCELED
```

#### Checkpoint

每个节点执行完成后保存：

- node_id
- input
- output
- variables
- next_nodes
- status

失败后可从最近 checkpoint 恢复。

### 7.7 验收标准

| 验收项 | 标准 |
|---|---|
| 条件分支 | condition 节点可控制路径 |
| 并行执行 | parallel 分支可同时执行并 join |
| 重试 | HTTP/LLM 节点失败可按配置 retry |
| 审批 | approval 节点暂停，用户批准后继续 |
| 持久化 | 刷新页面不丢失运行状态 |
| 取消 | 用户可取消运行中 Workflow |

---

## 8. Sprint 14：Enterprise RAG

### 8.1 目标

将当前 RAG 从“可用”升级为“可信、可评测、可定位、可处理复杂文档”。

### 8.2 功能范围

#### 8.2.1 OCR 支持

支持：

- 扫描 PDF
- 图片
- 截图
- 含图片的 Office 文档

推荐方案：

| 方案 | 优点 | 缺点 | 适用场景 |
|---|---|---|---|
| PaddleOCR | 中文效果较好，本地部署 | 依赖较重 | 中文文档、私有部署 |
| Tesseract | 简单稳定 | 中文复杂版式一般 | 英文、简单扫描件 |
| 云 OCR | 效果好 | 数据外发、成本 | 非敏感文档 |

建议默认：PaddleOCR，可配置关闭。

当前落地状态（2026-07-07）：已新增 `app/ocr/` provider 层，`OCR_ENABLED=true` 默认开启；扫描 PDF 和图片会产生 `source_kind=ocr` 的可引用文本段，并携带 `ocr_bbox`、`ocr_confidence`、`page_no` 元数据。`ai-service` 已纳入 `paddleocr` 依赖，Docker 镜像同步安装 OpenCV 所需系统库；PaddleOCR 仍采用懒加载，识别失败时 fail-open，不影响普通 RAG 索引。

#### 8.2.2 Table QA

支持 Excel / CSV / Markdown Table / PDF Table。

策略：

```text
表格解析
  ↓
结构化 chunk
  ↓
字段 schema 推断
  ↓
SQL-like 查询 / Pandas Agent / Text-to-Query
  ↓
答案生成
```

#### 8.2.3 Precise Citation

从 source 升级为 citation：

```json
{
  "document_id": 12,
  "document_name": "设计文档.pdf",
  "page": 8,
  "chunk_id": "kb_1_doc_12_chunk_88",
  "start_offset": 120,
  "end_offset": 380,
  "quote": "...",
  "score": 0.87
}
```

前端展示：

- 文档名
- 页码
- chunk 高亮
- 相似度
- 点击打开文件预览

#### 8.2.4 Graph RAG

新增实体关系抽取：

```text
Chunk
  ↓
Entity Extraction
  ↓
Relation Extraction
  ↓
Graph Store
  ↓
Graph Retrieval + Vector Retrieval
```

短期可先落 MySQL 表：

```sql
CREATE TABLE kb_entity (...);
CREATE TABLE kb_relation (...);
```

当前落地状态（2026-07-07）：MySQL `kb_entity`/`kb_relation` 已作为 Go 侧持久化事实源；FastAPI 新增 `app/graphstore/` Neo4j 适配层，开启 `GRAPH_STORE_ENABLED=true` 时索引期 best-effort 同步实体关系到 Neo4j，开启 `GRAPH_RETRIEVAL_ENABLED=true` 时 RAG 检索图并入 `source_kind=graph` 的图检索候选。Neo4j 通过 `docker-compose.infra.yml --profile graph` 可选启动，关闭或不可用时自动降级为普通向量/关键词 RAG。

#### 8.2.5 Context Compression

解决召回内容过多问题：

```text
Recall Top K
  ↓
Rerank
  ↓
Redundancy Remove / MMR
  ↓
Contextual Compression
  ↓
Final Context
```

### 8.3 数据库设计

```sql
CREATE TABLE kb_chunk_metadata (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  kb_id BIGINT NOT NULL,
  document_id BIGINT NOT NULL,
  chunk_id VARCHAR(255) NOT NULL,
  page_no INT NULL,
  section_title VARCHAR(255) NULL,
  start_offset INT NULL,
  end_offset INT NULL,
  token_count INT NULL,
  metadata JSON NULL,
  create_time DATETIME,
  update_time DATETIME,
  deleted BIGINT DEFAULT 0,
  UNIQUE KEY uk_chunk (chunk_id, deleted)
);

CREATE TABLE kb_entity (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  kb_id BIGINT NOT NULL,
  document_id BIGINT NOT NULL,
  entity_name VARCHAR(255) NOT NULL,
  entity_type VARCHAR(64) NOT NULL,
  description TEXT NULL,
  create_time DATETIME,
  update_time DATETIME,
  deleted BIGINT DEFAULT 0
);

CREATE TABLE kb_relation (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  kb_id BIGINT NOT NULL,
  source_entity_id BIGINT NOT NULL,
  target_entity_id BIGINT NOT NULL,
  relation_type VARCHAR(128) NOT NULL,
  evidence_chunk_id VARCHAR(255) NULL,
  confidence DECIMAL(5,4) DEFAULT 1.0000,
  create_time DATETIME,
  update_time DATETIME,
  deleted BIGINT DEFAULT 0
);
```

### 8.4 验收标准

| 验收项 | 标准 |
|---|---|
| OCR | 扫描 PDF 可入库并问答 |
| 表格 | Excel 中的数值问题可正确回答 |
| 引用 | 答案引用能定位到页码和 chunk |
| Graph RAG | 能回答实体关系类问题 |
| 降级 | OCR/Graph 不可用时不影响普通 RAG |

当前实现验收：

- OCR：图片格式已加入知识库上传白名单；OCR 关闭时返回空 OCR 段，开启时生成可引用 OCR 段。
- 表格：Excel loader 输出 table-aware markdown 与 Sheet/列/行数元数据。
- 引用：chunk metadata 保存 page/sheet/offset/quote/source_kind。
- Graph RAG：MySQL 持久化实体关系，Neo4j 可选写入与检索，sources 携带 entities/relations。
- 降级：PaddleOCR/Neo4j/MeiliSearch 任一增强不可用时均不阻断普通 RAG。

---

## 9. Sprint 15：Evaluation Center

### 9.1 目标

建立 Prompt、RAG、Agent、Workflow 的自动评测能力。

### 9.2 核心概念

| 概念 | 说明 |
|---|---|
| Dataset | 评测数据集 |
| Case | 单条测试用例 |
| Experiment | 一次评测实验 |
| Metric | 指标 |
| Report | 评测报告 |

### 9.3 评测类型

#### RAG Evaluation

指标：

- answer correctness
- faithfulness
- context precision
- context recall
- citation accuracy
- latency
- token cost

#### Prompt Evaluation

指标：

- 输出格式合规率
- 任务完成率
- JSON parse success rate
- 人工评分
- LLM-as-Judge 评分

#### Agent Evaluation

指标：

- success rate
- tool call accuracy
- step count
- loop count
- error recovery rate
- cost

#### Workflow Evaluation

指标：

- run success rate
- node failure rate
- average duration
- retry count
- approval wait time

### 9.4 数据库设计

```sql
CREATE TABLE eval_dataset (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(128) NOT NULL,
  dataset_type VARCHAR(32) NOT NULL,
  description TEXT,
  create_by BIGINT NOT NULL,
  create_time DATETIME,
  update_time DATETIME,
  deleted BIGINT DEFAULT 0
);

CREATE TABLE eval_case (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  dataset_id BIGINT NOT NULL,
  input JSON NOT NULL,
  expected_output JSON NULL,
  reference_answer TEXT NULL,
  tags JSON NULL,
  create_time DATETIME,
  update_time DATETIME,
  deleted BIGINT DEFAULT 0
);

CREATE TABLE eval_experiment (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  dataset_id BIGINT NOT NULL,
  target_type VARCHAR(32) NOT NULL,
  target_id BIGINT NOT NULL,
  status VARCHAR(32) NOT NULL,
  config JSON NULL,
  summary JSON NULL,
  create_by BIGINT NOT NULL,
  create_time DATETIME,
  update_time DATETIME,
  deleted BIGINT DEFAULT 0
);

CREATE TABLE eval_result (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  experiment_id BIGINT NOT NULL,
  case_id BIGINT NOT NULL,
  output JSON NULL,
  metrics JSON NULL,
  score DECIMAL(8,4) NULL,
  error_msg TEXT NULL,
  latency_ms BIGINT NULL,
  token_usage JSON NULL,
  create_time DATETIME
);
```

### 9.5 API 设计

```text
GET    /api/eval/dataset/page
POST   /api/eval/dataset/add
GET    /api/eval/case/page
POST   /api/eval/case/add
POST   /api/eval/experiment/run
GET    /api/eval/experiment/page
GET    /api/eval/experiment/:id/report
POST   /api/eval/experiment/:id/compare
```

### 9.6 验收标准

| 验收项 | 标准 |
|---|---|
| 数据集 | 可创建 RAG/Prompt/Agent 数据集 |
| 实验 | 可对指定 Prompt/RAG 配置运行评测 |
| 报告 | 展示平均分、失败用例、成本和延迟 |
| 对比 | 可比较两个 Prompt 或两个 RAG 配置 |

---

## 10. Sprint 16：Plugin / Webhook / SDK 平台化

### 10.1 目标

将 Tool Center、MCP Center 升级为完整扩展平台。

### 10.2 Plugin Manifest

```json
{
  "name": "github-plugin",
  "version": "1.0.0",
  "description": "GitHub integration",
  "auth": {
    "type": "api_key",
    "fields": ["GITHUB_TOKEN"]
  },
  "tools": [
    {
      "name": "list_issues",
      "method": "GET",
      "url": "https://api.github.com/repos/{{owner}}/{{repo}}/issues"
    }
  ],
  "webhooks": [
    {
      "event": "github.push",
      "path": "/webhook/github/push"
    }
  ]
}
```

### 10.3 Webhook

新增外部事件入口：

```text
External System
  ↓
Webhook Endpoint
  ↓
Signature Verify
  ↓
Event Normalize
  ↓
Workflow Trigger / Agent Trigger
```

### 10.4 SDK

建议优先生成：

- TypeScript SDK
- Python SDK
- OpenAPI spec

### 10.5 数据库设计

```sql
CREATE TABLE plugin (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(128) NOT NULL,
  version VARCHAR(32) NOT NULL,
  manifest JSON NOT NULL,
  status TINYINT DEFAULT 1,
  create_by BIGINT NOT NULL,
  create_time DATETIME,
  update_time DATETIME,
  deleted BIGINT DEFAULT 0
);

CREATE TABLE webhook_endpoint (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(128) NOT NULL,
  event_type VARCHAR(128) NOT NULL,
  secret VARCHAR(255) NOT NULL,
  target_type VARCHAR(32) NOT NULL,
  target_id BIGINT NOT NULL,
  create_by BIGINT NOT NULL,
  create_time DATETIME,
  update_time DATETIME,
  deleted BIGINT DEFAULT 0
);

CREATE TABLE webhook_event (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  endpoint_id BIGINT NOT NULL,
  event_type VARCHAR(128) NOT NULL,
  payload JSON NOT NULL,
  status VARCHAR(32) NOT NULL,
  error_msg TEXT NULL,
  create_time DATETIME
);
```

### 10.6 验收标准

| 验收项 | 标准 |
|---|---|
| Plugin | 可导入 manifest 并生成工具 |
| Webhook | 外部请求可触发 Workflow |
| 签名 | Webhook 支持 secret 校验 |
| SDK | OpenAPI 可生成 TS/Python 客户端 |

---

## 11. Sprint 17：Observability、Audit 与 Cost Center

### 11.1 目标

让所有 AI 调用可追踪、可审计、可计费、可优化。

### 11.2 LLM Call Log

记录每一次 LLM 调用：

- user_id
- request_id
- trace_id
- module
- model
- prompt_tokens
- completion_tokens
- total_tokens
- latency_ms
- cost
- status
- error_msg

### 11.3 Cost Center

维度：

- 按用户
- 按模型
- 按模块
- 按日期
- 按知识库
- 按 Agent
- 按 Workflow

指标：

- total_tokens
- total_cost
- avg_latency
- p95_latency
- error_rate
- success_rate

### 11.4 Audit Log

记录敏感操作：

| 分类 | 操作 |
|---|---|
| Auth | login/logout/change password |
| User | add/update/delete/status |
| Model | add/update/delete api key |
| KB | document upload/delete/rebuild |
| Tool/MCP | add/update/test/delete |
| Agent/Workflow | run/update/delete |
| Plugin/Webhook | install/delete/trigger |

### 11.5 数据库设计

```sql
CREATE TABLE llm_call_log (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT NOT NULL,
  request_id VARCHAR(128),
  trace_id VARCHAR(128),
  module VARCHAR(64) NOT NULL,
  model_name VARCHAR(128) NOT NULL,
  provider VARCHAR(128) NULL,
  prompt_tokens INT DEFAULT 0,
  completion_tokens INT DEFAULT 0,
  total_tokens INT DEFAULT 0,
  latency_ms BIGINT DEFAULT 0,
  cost DECIMAL(12,6) DEFAULT 0,
  status VARCHAR(32) NOT NULL,
  error_msg TEXT NULL,
  create_time DATETIME,
  INDEX idx_user_time (user_id, create_time),
  INDEX idx_trace (trace_id)
);

CREATE TABLE audit_log (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT NULL,
  action VARCHAR(128) NOT NULL,
  resource_type VARCHAR(64) NOT NULL,
  resource_id BIGINT NULL,
  ip VARCHAR(64) NULL,
  user_agent VARCHAR(512) NULL,
  request_id VARCHAR(128) NULL,
  detail JSON NULL,
  create_time DATETIME,
  INDEX idx_user_time (user_id, create_time),
  INDEX idx_resource (resource_type, resource_id)
);

CREATE TABLE model_price (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  provider VARCHAR(128) NOT NULL,
  model_name VARCHAR(128) NOT NULL,
  input_price_per_1k DECIMAL(12,8) NOT NULL,
  output_price_per_1k DECIMAL(12,8) NOT NULL,
  currency VARCHAR(16) DEFAULT 'USD',
  create_time DATETIME,
  update_time DATETIME,
  deleted BIGINT DEFAULT 0
);
```

### 11.6 前端页面

```text
Observability
  ├── LLM Calls
  ├── Cost Dashboard
  ├── Model Ranking
  ├── Error Analysis
  └── Audit Logs
```

### 11.7 验收标准

| 验收项 | 标准 |
|---|---|
| LLM 调用 | 每次 Chat/RAG/Agent/Workflow 调用都有日志 |
| 成本统计 | 可按日期/模型/用户聚合 |
| 审计 | 敏感操作可查询 |
| Trace | request_id/trace_id 可关联前后端与 FastAPI |

---

## 12. 数据库升级计划

### 12.1 迁移策略

当前项目通过 `init.sql` 初始化数据库。后续建议引入 migration 工具，而不是只维护 init.sql。

推荐方案：

| 方案 | 说明 | 建议 |
|---|---|---|
| golang-migrate | Go 生态成熟，适合后端主导 schema | 推荐 |
| Atlas | 声明式 schema 管理 | 中长期可考虑 |
| 手写 SQL + Makefile | 简单直接 | 过渡期可用 |

建议目录：

```text
ai-workspace-backend/
  migrations/
    000001_init.up.sql
    000001_init.down.sql
    000002_memory.up.sql
    000002_memory.down.sql
    000003_eval.up.sql
    000003_eval.down.sql
```

### 12.2 兼容原则

1. 现有 22 张表不破坏字段语义。
2. 新表统一使用：
   - `BIGINT AUTO_INCREMENT`
   - `deleted BIGINT DEFAULT 0`
   - `create_time`
   - `update_time`
3. 用户私有资源必须有归属列：
   - `create_by`
   - `user_id`
   - 或明确声明 Owner 字段。
4. 所有新增表同步：
   - GORM model
   - repository
   - migration
   - init.sql
   - 测试数据

---

## 13. API 升级计划

### 13.1 命名原则

继续沿用当前约定：

```text
GET    /:id
POST   /add
PUT    /:id
DELETE /:id
```

避免新增：

```text
/delete/:id
/update
/get/:id
```

### 13.2 SSE 约定扩展

当前已有：

```json
{"type":"sources"}
{"type":"usage"}
{"type":"title"}
{"type":"status"}
```

建议扩展：

```json
{"type":"memory", "data": {...}}
{"type":"agent_step", "data": {...}}
{"type":"workflow_step", "data": {...}}
{"type":"tool_call", "data": {...}}
{"type":"citation", "data": {...}}
{"type":"cost", "data": {...}}
```

### 13.3 内部服务契约

所有 Go → FastAPI 请求统一经过 `pkg/fastapi/`，并增加：

- request_id 透传（已落地：`X-Request-ID` 从 Gin context 进入 FastAPI 请求头）
- traceparent 透传（已落地：OpenTelemetry propagator 注入 W3C trace context）
- timeout 分级（已落地：默认 client timeout、长耗时调用 `PostForDataWithTimeout`、SSE 独立 stream client）
- retry 策略（已落地：非流式 JSON 调用仅重试传输错误与 HTTP 502/503/504，避免 4xx 和 SSE 重复执行）
- structured error（已落地：`pkg/fastapi.Error` 暴露 path/status/code/message/body/underlying error）

---

## 14. 前端升级计划

### 14.1 新增导航结构

```text
AI Workspace
  ├── Chat
  ├── Knowledge
  ├── Memory
  ├── Agent
  │   ├── Agents
  │   ├── Agent Teams
  │   └── Marketplace
  ├── Workflow
  │   ├── Workflows
  │   ├── Runs
  │   └── Approvals
  ├── Evaluation
  │   ├── Datasets
  │   ├── Experiments
  │   └── Reports
  ├── Plugin
  │   ├── Tools
  │   ├── MCP
  │   ├── Plugins
  │   └── Webhooks
  ├── Observability
  │   ├── Usage
  │   ├── Cost
  │   ├── LLM Calls
  │   └── Audit Logs
  └── System
```

### 14.2 组件升级

建议新增公共组件：

| 组件 | 用途 |
|---|---|
| `RunTimeline` | Agent/Workflow 执行轨迹 |
| `CitationPanel` | RAG 引用展示 |
| `MemoryReferencePanel` | 本次回答使用的记忆 |
| `CostBadge` | Token/Cost 展示 |
| `JsonViewer` | Tool/Workflow/Agent 输入输出 |
| `ApprovalCard` | Workflow 审批节点 |
| `EvalMetricCard` | 评测指标卡 |
| `TraceLink` | trace_id/request_id 跳转 |

### 14.3 前端测试

重点补充：

```text
src/api/__tests__/
  memory.spec.ts
  agent-team.spec.ts
  workflow-run.spec.ts
  eval.spec.ts
  webhook.spec.ts
  observability.spec.ts
```

---

## 15. AI 服务升级计划

### 15.1 模块结构建议

```text
ai-service/app/
  memory/
    extractor.py
    retriever.py
    context_builder.py
    router.py
  agent_team/
    graph.py
    supervisor.py
    roles.py
    router.py
  workflow_runtime/
    engine.py
    nodes/
    checkpoint.py
    router.py
  evaluation/
    datasets.py
    metrics.py
    judge.py
    runner.py
    router.py
  observability/
    callback.py
    usage.py
    cost.py
```

### 15.2 LLM Callback 统一化

所有 LLM 调用必须经过统一 wrapper：

```python
class LLMRuntime:
    async def stream_chat(...):
        ...

    async def invoke(...):
        ...

    async def embed(...):
        ...
```

统一采集：

- model
- provider
- token usage
- latency
- error
- trace_id
- module

### 15.3 RAG Pipeline 标准化

```text
Load Document
  ↓
Parse
  ↓
Chunk
  ↓
Metadata Enrich
  ↓
Embedding
  ↓
Vector Upsert
  ↓
Keyword Upsert
  ↓
Entity Extract Optional
  ↓
Graph Upsert Optional
```

---

## 16. 后端升级计划

### 16.1 Repository 规范延续

所有新增私有资源必须走 repository 层，不允许 service 层直接写 GORM ownership 查询。

新增 repository：

```text
MemoryRepository
AgentTeamRepository
WorkflowRunRepository
EvaluationRepository
PluginRepository
WebhookRepository
ObservabilityRepository
AuditRepository
```

### 16.2 Service 层职责

Go Service 只负责：

- 参数校验
- 权限校验
- 资源归属校验
- 状态流转
- 数据库事务
- 调用 FastAPI
- 调用 MinIO / Redis
- 返回标准响应

不负责：

- LLM prompt 构造
- Embedding
- Rerank
- Agent reasoning
- Workflow AI node execution

### 16.3 中间件增强

新增：

- Audit middleware
- Cost tracking middleware
- Request quota middleware
- Per-model rate limit

---

## 17. DevOps 与部署升级

### 17.1 Docker Compose

新增可选服务：

```yaml
services:
  otel-collector:
    image: otel/opentelemetry-collector-contrib

  prometheus:
    image: prom/prometheus

  grafana:
    image: grafana/grafana
```

Graph RAG 可选：

```yaml
services:
  neo4j:
    image: neo4j:5-community
    profiles: ["graph"]
```

默认不启用，避免部署成本过高；需要图检索时用 `docker-compose -f docker-compose.infra.yml --profile graph up -d`。

### 17.2 配置项

新增后端配置：

```yaml
memory:
  enabled: true
  semantic_top_k: 5

evaluation:
  enabled: true
  max_concurrency: 3

cost:
  enabled: true
  default_currency: USD

audit:
  enabled: true
```

新增 AI 服务配置：

```env
MEMORY_ENABLED=true
MEMORY_RECALL_TOP_K=5
OCR_ENABLED=true
OCR_PROVIDER=paddleocr
GRAPH_STORE_ENABLED=false
GRAPH_RETRIEVAL_ENABLED=false
NEO4J_URI=bolt://localhost:7687
NEO4J_USERNAME=neo4j
NEO4J_PASSWORD=neo4j-password
NEO4J_DATABASE=neo4j
EVAL_JUDGE_MODEL=...
```

### 17.3 CI 增强

当前 CI 基础上增加：

- migration dry-run
- OpenAPI diff
- API contract test
- Docker Compose smoke test
- frontend route build test
- AI service unit test 全量运行

---

## 18. 测试与验收标准

### 18.1 测试矩阵

| 层级 | 测试 |
|---|---|
| Go Backend | repository test、service test、handler test、ownership test |
| FastAPI | unit test、RAG test、Agent graph test、Workflow runtime test |
| Frontend | API contract test、component test、route guard test |
| E2E | Chat、RAG、Memory、Agent Team、Workflow Run |
| Integration | Docker Compose smoke test |
| Evaluation | RAG regression dataset、Prompt regression dataset |

### 18.2 必跑命令

#### Go

```bash
cd ai-workspace-backend
gofmt -l -w .
go vet ./...
go test ./...
make build
```

#### AI Service

```bash
cd ai-service
uv sync --frozen
uv run python -m unittest discover tests
```

#### Frontend

```bash
cd ai-workspace-web
pnpm install --frozen-lockfile
pnpm exec vue-tsc --noEmit
pnpm test
pnpm build
```

#### Docker Smoke Test

```bash
docker-compose -f docker-compose.infra.yml up -d
docker-compose -f docker-compose.app.yml up -d --build
curl http://localhost:3000
curl http://localhost:8080/health
curl http://localhost:8001/health
```

---

## 19. 风险与控制措施

| 风险 | 影响 | 控制措施 |
|---|---|---|
| Memory 污染 | 错误记忆影响回答 | memory confidence、用户确认、禁用机制 |
| Agent 死循环 | 成本失控 | max_steps、max_tokens、timeout、cost limit |
| Workflow 长任务卡死 | 状态不一致 | checkpoint、heartbeat、reconcile job |
| RAG 引用不准 | 降低可信度 | citation offset、page metadata、eval dataset |
| OCR 依赖重 | 部署复杂 | 默认开启，缺依赖时 fail-open |
| Graph RAG 过早复杂化 | 开发成本高 | 先 MySQL 实体关系表，后续再 Neo4j |
| Evaluation 结果不稳定 | 指标不可比 | 固定 judge model、保存评测配置和输出 |
| 成本统计不准 | 预算失控 | model_price 表、usage fallback、手动校准 |
| 插件安全 | SSRF / 密钥泄露 | URL 白名单、secret 加密、权限隔离、请求审计 |

---

## 20. 推荐实施顺序

### Phase 1：先打通智能上下文闭环

优先做：

1. Memory Center
2. Context Builder
3. LLM Call Log
4. Cost 基础统计

原因：Memory 是后续 Agent、Workflow、RAG 的共享基础。

### Phase 2：增强执行能力

继续做：

1. Multi-Agent
2. Agent Marketplace
3. Workflow 2.0 Runtime
4. Run Timeline

原因：这一步让系统从“问答工具”升级为“任务执行平台”。

### Phase 3：增强可信度

继续做：

1. Enterprise RAG
2. Precise Citation
3. Evaluation Center
4. Regression Dataset

原因：AI 系统必须能验证质量，否则难以长期迭代。

### Phase 4：平台化与治理

最后做：

1. Plugin System
2. Webhook
3. SDK
4. Audit
5. Observability Dashboard

原因：平台化能力应建立在稳定的核心能力之上。

---

## 最终建议

AI Workspace v2.0 的主线应定义为：

```text
Memory-first AI Workspace
```

也就是先让系统具备“长期上下文”和“项目级认知”，再扩展 Multi-Agent、Workflow Runtime、Evaluation、Plugin 与 Cost Governance。

最小可落地版本建议是：

```text
Sprint 11 Memory Center
+ Sprint 17 LLM Call Log / Cost 基础版
+ Sprint 13 Workflow Run 持久化基础版
```

这三项完成后，AI Workspace 将从“功能完整”进入“可持续智能化演进”的阶段。

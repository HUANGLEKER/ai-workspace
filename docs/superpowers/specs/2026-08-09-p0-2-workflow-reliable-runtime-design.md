# P0-2 Workflow 可靠运行设计

## 1. 背景

当前 Workflow 运行链路为同步请求：

```text
Web POST /api/workflow/:id/run
→ Gateway 创建 RUNNING run
→ 同一 HTTP 请求调用 FastAPI /workflow/run
→ FastAPI 在内存中执行完整 definition
→ Gateway 最后统一保存 run、step 和 approval
→ Web 获得完整结果
```

该模型无法可靠处理 Gateway 或 Runtime 重启、网络断连、浏览器重试以及取消与完成并发。现有 `wait` 最多暂停数秒后继续，`approval` 只返回标记但不阻止后续节点；审批通过会直接把 run 标为成功，而不是从暂停点恢复。Runtime 没有 checkpoint，Gateway 使用陈旧对象无条件保存 run，可能覆盖并发取消。

P0-0 已提供 `AsyncOperation` 控制平面，具备稳定幂等键、租约、owner、fence token、受控重试和过期接管能力。P0-2 在此基础上建立可恢复的 Workflow 串行执行骨架。

本设计不承诺跨 MySQL、Runtime 与任意外部系统的数学 exactly-once。目标是：

- MySQL 保存唯一业务事实；
- `AsyncOperation` 提供可靠的 at-least-once 投递；
- run generation 与 operation fence 阻止旧 worker 提交；
- checkpoint 支持串行流程从持久化边界恢复；
- 下游接受稳定幂等键时实现 effectively-once；
- 无法安全重放的外部写结果不确定时进入 `UNKNOWN`。

## 2. 范围与非目标

### 2.1 P0-2 范围

- Workflow 启动公开支持 `Idempotency-Key`。
- 启动接口改为异步创建 run 和 dispatch operation，返回 `202 Accepted`。
- 建立 Workflow 专用 `AsyncOperation` consumer。
- 固化 definition snapshot，并实现 Runtime checkpoint/resume 协议。
- wait 节点真实暂停，通过延时 operation 恢复。
- approval 节点真实暂停，审批后恢复或失败。
- 取消使用条件迁移、generation 和 fencing，不能被迟到结果覆盖。
- 为节点声明副作用能力，限制自动恢复范围。
- 持久化 Workflow 事件，并通过可重放 SSE 推送状态。
- 同步 Gateway、Runtime、Web、OpenAPI、migration 和 `init.sql`。

### 2.2 非目标

以下能力不在本工作包内，也不得在完成声明中暗示已经具备：

- `parallel`、`join` 的分支级 checkpoint 与崩溃恢复；
- 任意 `loop` 的中间迭代恢复；
- P1-1 Agent action ledger；
- P1-2 出站 Webhook 独立可靠投递；
- P1-3 Scheduler 多实例分布式执行；
- 外部事件型 wait；
- `UNKNOWN` 的管理员人工裁决 UI。

P0-2 只保证可恢复的串行骨架。包含不受支持控制流的 definition 应在启动或 Runtime 校验阶段明确拒绝可靠模式，而不是伪装成可恢复。

## 3. 方案与职责边界

采用“Run 事实表 + `AsyncOperation` 投递 + Runtime checkpoint”方案。

| 记录 | 职责 |
|---|---|
| `workflow_run` | 运行业务事实、状态、定义快照、generation 和 checkpoint |
| `workflow_run_step` | 节点尝试、输入输出及副作用状态 |
| `async_operation` | dispatch、resume、wake 的可靠投递、租约与 fencing |
| `workflow_run_event` | SSE 可重放的持久化事件 |
| `workflow_approval` | 审批事实和单次决策 |

`AsyncOperation` 不替代 `workflow_run`。一个 run 在生命周期中可以产生多个 operation。Gateway/MySQL 是事实源；FastAPI 不读取 MySQL，也不独立保存 run，只根据 Gateway 传入的 definition snapshot、inputs 和 checkpoint 执行到下一个持久化边界。

分层保持现有约束：

- handler 处理 HTTP、认证上下文和 SSE 生命周期；
- service 编排业务事务和 Runtime 调用；
- repository 是所有 MySQL 访问、用户归属校验和条件状态迁移的唯一入口；
- Go 调用 Runtime 统一经过 `ai-workspace-backend/pkg/fastapi/`；
- Go 不直接调用 LLM，FastAPI 不访问 MySQL。

## 4. Run 状态机

统一状态：

```text
PENDING
DISPATCHING
RUNNING
WAITING
APPROVAL_REQUIRED
SUCCEEDED
FAILED
UNKNOWN
CANCELLED
```

允许迁移：

```text
PENDING → DISPATCHING → RUNNING

RUNNING → WAITING
RUNNING → APPROVAL_REQUIRED
RUNNING → SUCCEEDED
RUNNING → FAILED
RUNNING → UNKNOWN

WAITING → DISPATCHING
APPROVAL_REQUIRED → DISPATCHING

PENDING | DISPATCHING | RUNNING |
WAITING | APPROVAL_REQUIRED → CANCELLED
```

终态：

```text
SUCCEEDED
FAILED
UNKNOWN
CANCELLED
```

所有迁移都由 repository 在事务内按期望源状态和 generation 条件执行。禁止使用整行无条件 `Save` 更新运行状态。

`UNKNOWN` 表示某个不支持安全重放的写副作用可能已经发生，但系统无法确认最终结果。它是终态，不自动重试，也不向普通用户展示“重试当前运行”操作。

## 5. 数据模型

### 5.1 `workflow_run`

在现有字段基础上新增或规范化：

```text
idempotency_key
request_hash
definition_hash
definition_snapshot
generation
checkpoint
current_node_id
dispatch_status
error_code
wake_at
started_at
finished_at
```

关键约束：

```text
UNIQUE(user_id, workflow_id, idempotency_key, deleted)
```

字段语义：

- `idempotency_key`：客户端生成的稳定启动键；
- `request_hash`：canonical 输入和影响运行语义的启动参数摘要；
- `definition_snapshot`：启动时固化的 definition，之后编辑 Workflow 不影响该 run；
- `definition_hash`：definition snapshot 的摘要，用于 Runtime 请求与 checkpoint 校验；
- `generation`：每个新的 dispatch/resume/wake intent 递增一次；
- `checkpoint`：Runtime 返回的可恢复状态；
- `current_node_id`：最近持久化边界对应的节点；
- `dispatch_status`：用于诊断当前投递阶段，不替代 run 状态；
- `wake_at`：仅在 `WAITING` 时表示计划恢复时间；
- `started_at`、`finished_at`：替代含义模糊的旧时间字段，迁移时保留历史数据。

JSON 字段使用明确的 JSON 类型或项目既有序列化类型，不在日志中输出可能包含 Secret 的完整 definition、inputs、checkpoint 或 output。

### 5.2 `workflow_run_step`

新增或规范化：

```text
attempt
input_hash
action_key
capability
side_effect_status
operation_id
fencing_token
```

唯一约束：

```text
UNIQUE(run_id, node_id, attempt, deleted)
```

副作用状态：

```text
NONE
INTENT_RECORDED
EXECUTING
SUCCEEDED
FAILED
UNKNOWN
```

`attempt` 表示该节点在该 run 中的逻辑尝试编号。`operation_id` 和 `fencing_token` 记录产生本次提交的控制平面身份，便于拒绝旧 worker 并保留诊断依据。

### 5.3 `workflow_run_event`

新增表：

```text
id
run_id
sequence
event_type
payload
created_at
```

唯一约束：

```text
UNIQUE(run_id, sequence)
```

`sequence` 在同一 run 内严格递增。事件必须和对应 run、step、checkpoint 或 approval 更新在同一个 MySQL 事务内提交。SSE 只读取事件，不是事实源。

首期事件类型：

```text
RUN_CREATED
RUN_DISPATCHING
RUN_STARTED
RUN_WAITING
APPROVAL_REQUIRED
APPROVAL_APPROVED
APPROVAL_REJECTED
STEP_STARTED
STEP_SUCCEEDED
STEP_FAILED
STEP_UNKNOWN
RUN_SUCCEEDED
RUN_FAILED
RUN_UNKNOWN
RUN_CANCELLED
```

事件 payload 仅包含客户端增量更新所需字段，不包含 `llm_config`、API key、authorization header、完整 Secret 或内部 lease owner。

### 5.4 `workflow_approval`

保留审批事实表并增加唯一约束：

```text
UNIQUE(run_id, node_id, deleted)
```

状态至少包括：

```text
PENDING
APPROVED
REJECTED
INVALIDATED
```

审批决定必须使用条件更新，确保只有指定 approver 能把 `PENDING` 决定一次。

## 6. AsyncOperation 契约

新增 operation types：

```text
WORKFLOW_RUN_DISPATCH
WORKFLOW_RUN_RESUME
WORKFLOW_RUN_WAKE
```

稳定幂等键：

```text
workflow-run:{runID}:g{generation}
workflow-resume:{runID}:g{generation}
workflow-wake:{runID}:g{generation}
```

operation payload 固化：

```json
{
  "run_id": 123,
  "generation": 2
}
```

payload 不复制 definition、inputs 或 checkpoint，consumer 通过 repository 按 run ID 和用户隔离规则读取 MySQL 事实。

每创建一个新的 dispatch、resume 或 wake intent：

1. 锁定 run；
2. 确认 run 处于允许迁移的非终态；
3. `generation + 1`；
4. 以新 generation 创建 operation；
5. 将新启动的 run 保持为 `PENDING`；resume intent 将 run 更新为 `DISPATCHING`；wake intent 将 run 保持为 `WAITING`；
6. 写入与该状态迁移对应的事件；
7. 在同一事务提交。

checkpoint 提交本身不增加 generation。operation fence 防止同一 operation 的旧 owner 提交；run generation 防止旧 operation、重复恢复或迟到 Runtime 响应推进当前 run。两者必须同时校验，不能互相替代。

## 7. Workflow 启动接口

公开接口：

```http
POST /api/workflow/{workflowId}/run
Idempotency-Key: <client-generated-key>
```

`Idempotency-Key` 在 P0-2 可靠运行入口中为必需请求头。缺失或格式非法返回可诊断的 `400`，避免 Gateway 生成的临时 key 让浏览器网络重试失去幂等语义。key 必须设置合理长度上限并作为不透明字符串处理。

Gateway 在单一事务内：

1. 校验 Workflow 属于当前用户且可运行；
2. 校验 definition 是否属于 P0-2 支持的可靠串行范围；
3. canonicalize inputs 及影响运行语义的参数；
4. 计算 `request_hash`；
5. 固化 `definition_snapshot` 并计算 `definition_hash`；
6. create-or-get `workflow_run`；
7. 新 run 增加 generation 并创建 `WORKFLOW_RUN_DISPATCH`；
8. 写 `RUN_CREATED` 事件。`RUN_DISPATCHING` 由 consumer 成功领取并开始处理初始 operation 时写入，随后再写 `RUN_STARTED`。

相同 `(user_id, workflow_id, idempotency_key)`：

- `request_hash` 相同：返回原 run，不重复创建 operation；
- `request_hash` 不同：返回 `409 Conflict`；
- 资源归属校验保持既有 404/403 语义，不通过错误差异泄露其他用户的 key 或 run。

异步响应：

```json
{
  "runId": 123,
  "status": "PENDING",
  "statusUrl": "/api/workflow/run/123",
  "eventsUrl": "/api/workflow/run/123/events"
}
```

HTTP 状态为 `202 Accepted`。重复请求返回同一 `runId` 和当前真实状态；即使 run 已终态也不得重新执行。

## 8. Workflow consumer

新增专用 `WorkflowAsyncOperationConsumer`，只领取三种 Workflow operation，不得领取 KB 或未来其他领域 operation。其并发上限与 KB consumer 独立配置或使用安全的固定默认值。

单个 operation 的处理流程：

```text
claim operation
→ transaction:
    锁定并读取 run
    校验 run 非终态
    校验 payload generation == run.generation
    校验 operation type 对应当前 run 状态
    将初始 PENDING run 先推进为 DISPATCHING 并写 RUN_DISPATCHING event
    将 DISPATCHING run 推进为 RUNNING
    写 RUN_STARTED event
→ 启动 lease heartbeat
→ 通过 pkg/fastapi 调用 Runtime
→ transaction:
    校验 operation RUNNING + owner + fence + lease 未过期
    校验 run generation 未变化且仍允许提交
    保存 step/checkpoint/approval
    更新 run 状态
    写事件
    完成 operation
```

当 run 已终态、generation 不匹配、lease/fence 失效或 operation 与当前状态不匹配时，worker 丢弃 Runtime 结果，不更新 run、step 或事件。

heartbeat 失败意味着 ownership loss。worker 应取消关联 Runtime 请求，并禁止提交。正确性不依赖取消请求及时生效。

shutdown 顺序：

1. 停止领取新 operation；
2. 取消进行中的 Runtime 请求；
3. 等待 worker 在限定时间内退出；
4. 未提交 operation 由 lease 过期后被其他实例接管。

## 9. FastAPI checkpoint 协议

内部请求扩展为：

```json
{
  "run_id": "123",
  "operation_id": "456",
  "generation": 2,
  "fencing_token": 7,
  "definition_hash": "sha256:...",
  "definition": {},
  "inputs": {},
  "checkpoint": {
    "next_node_id": "node-4",
    "variables": {},
    "completed_nodes": [],
    "resume_input": {}
  }
}
```

Runtime 首先校验 definition、definition hash 和 checkpoint 结构。它只执行到下一个持久化边界：

- run 终态；
- wait；
- approval；
- 有外部写副作用的节点完成；
- 实现定义的串行 checkpoint interval。

响应：

```json
{
  "status": "CHECKPOINTED",
  "checkpoint": {},
  "steps": [],
  "output": {},
  "error": null,
  "wake_at": null,
  "approval": null
}
```

允许的 Runtime 状态：

```text
CHECKPOINTED
WAITING
APPROVAL_REQUIRED
SUCCEEDED
FAILED
UNKNOWN
```

`CHECKPOINTED` 表示当前 operation 已到达安全持久化边界但 run 未终结。Gateway 保存 checkpoint 和 steps、完成当前 operation，然后在同一事务创建下一 generation 的 `WORKFLOW_RUN_RESUME`，使长流程不占用一个无限期 operation。

Runtime 不保存业务 run，不读取 MySQL，也不自行调度 resume。它必须返回结构化错误：

```json
{
  "code": "NODE_TIMEOUT",
  "message": "...",
  "retryable": true,
  "side_effect": "NONE",
  "node_id": "node-3"
}
```

`side_effect` 取值：

```text
NONE
CONFIRMED
UNKNOWN
```

## 10. checkpoint 原子提交

Gateway 对 Runtime 响应的提交必须在一个 repository transaction 中完成：

1. 锁定 operation 和 run；
2. 校验 owner、fence、未过期 lease和 generation；
3. 校验 Runtime 返回与当前 definition hash、current node 和状态兼容；
4. create-or-update 本次 step attempt；
5. 保存 checkpoint、output、current node、wake time 或 approval；
6. 写相应事件；
7. 将当前 operation 标为 `SUCCEEDED`；
8. 如需继续，增加 generation 并创建唯一的 resume/wake operation；
9. 提交事务。

如果数据库提交失败，不确认当前 operation。接管 worker 使用相同 run 事实、operation payload 和 checkpoint 重试。对于不可安全重放的副作用，必须依赖已持久化的 step intent 和能力规则决定是否继续，而不是盲目再次执行。

## 11. Wait 语义

Runtime 遇到 wait 节点立即返回，不再调用 `sleep`：

```text
WAITING + checkpoint + wake_at
```

P0-2 支持：

```text
duration
wake_at
```

Gateway 原子提交：

```text
run.status = WAITING
run.checkpoint = response.checkpoint
run.current_node_id = wait node
run.wake_at = response.wake_at
current operation = SUCCEEDED
create WORKFLOW_RUN_WAKE with NextRunAt = wake_at
write RUN_WAITING event
```

wake operation 到期被领取后，必须重新锁定 run 并确认：

```text
run.status = WAITING
operation.generation = run.generation
wake_at <= now
```

随后把 run 推进为 `DISPATCHING/RUNNING` 并从 checkpoint 恢复。服务重启和多 Gateway 实例不会丢失 wake intent。

## 12. Approval 语义

Runtime 遇到 approval 节点必须停止，不执行后续节点：

```json
{
  "status": "APPROVAL_REQUIRED",
  "approval": {
    "node_id": "approval-1",
    "approver_id": 42,
    "message": "..."
  },
  "checkpoint": {
    "next_node_id": "after-approval",
    "variables": {},
    "completed_nodes": ["approval-1"],
    "resume_input": {}
  }
}
```

Gateway 在单一事务中：

1. 校验 approver 合法且不越权；
2. 保存 checkpoint；
3. create-or-get `workflow_approval`，唯一键为 run/node；
4. 将 run 更新为 `APPROVAL_REQUIRED`；
5. 完成当前 operation；
6. 写 `APPROVAL_REQUIRED` 事件。

审批通过：

```text
锁定 approval + run
→ approval 必须 PENDING 且 approver 匹配
→ run 必须 APPROVAL_REQUIRED
→ approval = APPROVED
→ checkpoint.resume_input 写入审批结果
→ generation + 1
→ create WORKFLOW_RUN_RESUME
→ run = DISPATCHING
→ write APPROVAL_APPROVED event
```

批准不得直接将 run 标记为成功。

审批拒绝：

```text
approval = REJECTED
run = FAILED
run.error_code = APPROVAL_REJECTED
finished_at = now
write APPROVAL_REJECTED event
write RUN_FAILED event
```

重复决定因 approval 条件更新失败而返回冲突或当前结果，不产生第二个 resume operation。

## 13. 取消语义

允许取消：

```text
PENDING
DISPATCHING
RUNNING
WAITING
APPROVAL_REQUIRED
```

取消事务：

1. 锁定当前用户拥有的 run；
2. 按期望源状态更新为 `CANCELLED`；
3. `generation + 1`，使所有旧 operation 失效；
4. 取消尚未领取的 Workflow operations；
5. 将 pending approval 更新为 `INVALIDATED`；
6. 设置 `finished_at`；
7. 写 `RUN_CANCELLED` 事件。

重复取消已 `CANCELLED` 的 run 幂等返回。取消其他终态 run 返回 `409`。取消与完成并发时，先获得 run 行锁并完成条件迁移者获胜；后到者必须读取并返回真实终态，禁止覆盖。

Gateway 可以 best-effort 取消进行中的 Runtime HTTP 请求，但运行正确性只依赖 generation 和 operation fence。

## 14. 节点副作用能力

节点能力：

```text
PURE
READ_ONLY
IDEMPOTENT_WRITE
NON_IDEMPOTENT_WRITE
```

默认分类：

| 节点 | 默认能力 |
|---|---|
| condition、switch、transform、join | `PURE` |
| LLM、search、RAG、memory read | `READ_ONLY` |
| GET、HEAD HTTP | `READ_ONLY` |
| 显式声明且验证下游幂等协议的 HTTP/Webhook | `IDEMPOTENT_WRITE` |
| Agent、MCP、普通 POST/PUT/PATCH/DELETE | `NON_IDEMPOTENT_WRITE` |

不能仅根据 PUT 或 DELETE method 推断可安全重放。`IDEMPOTENT_WRITE` 必须由 definition 显式声明下游接受稳定幂等键；Gateway/Runtime 校验器拒绝不完整声明。

稳定 action key：

```text
workflow:{runID}:{nodeID}:a{attempt}
```

`IDEMPOTENT_WRITE` 执行前必须先持久化：

```text
step.side_effect_status = INTENT_RECORDED
step.action_key = stable action key
```

Runtime 调用下游时注入相同 `Idempotency-Key`。结果未知时可使用同一个 action key 恢复，不得生成新 key。

`NON_IDEMPOTENT_WRITE` 也必须先持久化 intent。明确失败可记 `FAILED`；超时、断线、进程崩溃等导致结果不确定时：

```text
step.side_effect_status = UNKNOWN
run.status = UNKNOWN
```

禁止自动重放。

P0-2 不为 Agent/MCP 建立细粒度 action ledger，因此这两类节点默认不可自动恢复写副作用。需要安全重放时由 P1-1 扩展。

## 15. 错误与重试规则

| 场景 | 处理 |
|---|---|
| 启动请求或 definition 无效 | `FAILED` 或请求错误，不重试 |
| definition/checkpoint hash 不匹配 | `FAILED`，`CHECKPOINT_CONFLICT` |
| Runtime 传输错误且确认尚无副作用 | operation 受控重试 |
| `PURE` / `READ_ONLY` 结果未知 | 创建新 generation 的 resume operation |
| `IDEMPOTENT_WRITE` 结果未知 | 使用同 action key 恢复 |
| `NON_IDEMPOTENT_WRITE` 结果未知 | run/step 进入 `UNKNOWN` |
| operation lease/fence 失效 | 丢弃结果 |
| run generation 已变化 | 丢弃结果 |
| run 已取消或终态 | 停止，不创建后续 operation |
| checkpoint/event transaction 失败 | 不确认 operation，等待接管 |
| Runtime 明确不可重试错误 | `FAILED`，保存结构化 error code |

FastAPI 客户端现有“传输错误及 502/503/504 重试一次”规则不能无条件用于 Workflow 写副作用。Workflow consumer 必须根据当前节点能力和已持久化 side-effect intent 决定是否允许 transport retry；不满足安全条件时关闭自动重试并进入 `UNKNOWN`。

错误消息面向客户端时不得泄露下游凭据、完整请求头、`llm_config` 或内部拓扑。

## 16. Workflow SSE

Gateway 新增：

```http
GET /api/workflow/run/{runId}/events
Last-Event-ID: <sequence>
```

SSE 帧：

```text
id: 17
event: workflow
data: {"runId":123,"sequence":17,"type":"STEP_SUCCEEDED","status":"RUNNING","nodeId":"node-3","timestamp":"...","data":{}}
```

handler 流程：

1. 校验 run 属于当前用户；
2. 解析 `Last-Event-ID`，非法游标返回明确请求错误；
3. 分页读取 `sequence > cursor` 的持久化事件；
4. 追平后进入可取消的短轮询；
5. 定期发送 keepalive comment；
6. 客户端断开后立即退出，不影响 run 执行。

SSE 不使用进程内 channel 作为唯一来源，因此支持 Gateway 多实例、重启、断线重放和页面刷新。REST run detail/steps 仍是权威快照。客户端遇到未知事件、游标间隙或持续重连失败时，刷新 REST 快照后从已知 sequence 继续。

事件查询必须分页并设置单次上限，避免慢客户端无限占用内存。SSE 沿用认证、归属和必要限流，不把内部 operation/fence 字段暴露给浏览器。

## 17. Web 行为

启动流程：

```text
用户点击运行
→ Web 生成并持久化 idempotency key
→ POST /api/workflow/{id}/run
→ 收到 202 后立即显示 run
→ 连接 eventsUrl
→ 按 sequence 增量更新 run 和 step
→ 终态后关闭 SSE
```

重试规则：

- POST 未获得响应：复用同一个 key；
- 已获得 `runId`：不重复 POST，只重连 SSE；
- 页面刷新：先读取 run detail，再从本地最后 sequence 或服务端快照游标重连；
- 用户主动再次运行：生成新 key；
- `UNKNOWN`：展示“结果待确认”，不提供普通重试按钮。

Web API 类型必须覆盖全部新状态、`202` 启动 DTO、Workflow event 和 `Last-Event-ID`。Workflow SSE 可复用项目通用 SSE 解析原则，但必须支持事件 ID 和 JSON 事件，不改变 Chat/RAG 的 token 帧契约。

## 18. OpenAPI 与路由契约

`openapi/ai-workspace.v1.yaml` 必须登记：

- Workflow CRUD 既有接口；
- 异步 run 启动及必需的 `Idempotency-Key` header；
- `202`、`400`、`403/404`、`409` 响应；
- run detail、steps、cancel、approval approve/reject；
- Workflow 全部状态枚举；
- Workflow event schema；
- SSE endpoint 和 `Last-Event-ID` header。

路由继续位于 JWT 认证和现有高成本路由限流边界内。SSE GET 不触发新的运行，不应重复扣除 LLM 运行额度；启动 POST 保持现有 Workflow 高成本限流顺序。

## 19. Migration 与历史兼容

新增：

```text
ai-workspace-backend/migrations/000014_workflow_reliable_run.up.sql
ai-workspace-backend/migrations/000014_workflow_reliable_run.down.sql
```

同步修改：

```text
ai-workspace-backend/internal/model/
ai-workspace-backend/internal/repository/
ai-workspace/sql/init.sql
ai-workspace-backend/internal/migration/migration_test.go
```

旧状态映射：

```text
SUCCESS  → SUCCEEDED
CANCELED → CANCELLED
```

历史终态保留 output/error 和时间字段。历史非终态 run 不能猜测外部副作用是否已经发生，迁移为：

```text
status = UNKNOWN
error_code = LEGACY_STATE_UNKNOWN
```

历史 run 的 `idempotency_key` 使用确定性的 legacy key 或允许迁移期 nullable，但新入口必须写入非空 key。具体 DDL 应选择能安全回滚且不与现有数据冲突的方式，并由 migration test 覆盖唯一索引、事件 sequence、step attempt 和 approval 唯一约束。

Down migration 只回退 schema 和可逆状态名，不删除用户运行数据。若新增表无法无损映射回旧模型，down 应保留或显式重命名数据表，而不是静默丢失事件与 checkpoint 数据。

## 20. 主要实现位置

Gateway：

```text
ai-workspace-backend/internal/model/workflow.go
ai-workspace-backend/internal/model/async_operation.go
ai-workspace-backend/internal/repository/private_resources.go
ai-workspace-backend/internal/repository/async_operation.go
ai-workspace-backend/internal/service/workflow.go
ai-workspace-backend/internal/service/workflow_async_operation_consumer.go
ai-workspace-backend/internal/service/deps.go
ai-workspace-backend/internal/handler/workflow.go
ai-workspace-backend/internal/router/register.go
ai-workspace-backend/pkg/fastapi/
ai-workspace-backend/cmd/server/main.go
```

Runtime：

```text
ai-service/app/models/workflow.py
ai-service/app/workflow/engine.py
ai-service/app/workflow/router.py
```

Web 与契约：

```text
ai-workspace-web/src/api/workflow.ts
ai-workspace-web/src/views/workflow/index.vue
ai-workspace-web/src/views/workflow/workspace.ts
openapi/ai-workspace.v1.yaml
```

测试和 schema：

```text
ai-workspace-backend/internal/repository/*workflow*_test.go
ai-workspace-backend/internal/service/workflow_test.go
ai-workspace-backend/internal/service/workflow_async_operation_consumer_test.go
ai-workspace-backend/internal/handler/workflow_test.go
ai-workspace-backend/internal/migration/migration_test.go
ai-service/tests/test_workflow_runtime.py
ai-workspace-web/src/**/*.test.ts
ai-workspace-backend/migrations/000014_workflow_reliable_run.{up,down}.sql
ai-workspace/sql/init.sql
```

实现计划应以实际目录和已有测试组织为准；若目标测试文件尚不存在，则在对应层创建专注的测试文件，不把所有场景堆入单个超大文件。

## 21. TDD 策略

所有行为变更按红—绿—重构推进。每一组生产代码之前先运行对应失败测试，确认因缺失行为失败，而不是编译、fixture 或环境错误。

### 21.1 Gateway repository

覆盖：

- 并发 create-or-get 只创建一个 run 和一个初始 operation；
- 同 key、同 hash 返回原 run；
- 同 key、不同 hash 返回冲突；
- run 状态迁移拒绝非法源状态；
- 旧 generation、旧 owner、旧 fence 或过期 lease 不能提交；
- checkpoint、step、event 和 operation completion 原子提交；
- sequence 严格递增；
- 取消不能被迟到完成覆盖；
- approval 只能决定一次；
- wait operation 仅在 `NextRunAt` 到期后可领取。

### 21.2 Gateway service/consumer

覆盖：

- 启动只持久化 intent，不在 HTTP 请求内执行 Runtime；
- consumer 只领取 Workflow operation types；
- heartbeat ownership loss 取消请求并丢弃结果；
- `CHECKPOINTED` 创建下一 generation resume；
- wait 在重启后仍可恢复；
- approval 通过创建 resume，拒绝进入 `FAILED`；
- cancel 与 Runtime 完成并发只有一个终态；
- `NON_IDEMPOTENT_WRITE` 未知结果进入 `UNKNOWN`；
- Runtime transport retry 受 capability 门控；
- shutdown 停止领取并等待 worker。

### 21.3 Handler、SSE 与 OpenAPI

覆盖：

- 缺失/非法 `Idempotency-Key`；
- 首次和重复启动均返回稳定 run；
- 同 key 不同请求返回 `409`；
- SSE 归属隔离；
- `Last-Event-ID` 重放、分页、keepalive 和断连退出；
- REST snapshot 与事件状态一致；
- OpenAPI schema 与 handler DTO 一致。

### 21.4 Runtime

覆盖：

- definition hash 或 checkpoint 冲突被拒绝；
- 从 `next_node_id` 和 variables 恢复；
- wait 立即返回且不 sleep；
- approval 返回后不执行后续节点；
- 每个持久化边界只返回已完成 steps；
- `PURE`/`READ_ONLY` checkpoint 恢复；
- `IDEMPOTENT_WRITE` 使用稳定 action key；
- `NON_IDEMPOTENT_WRITE` 超时返回 `UNKNOWN` side effect；
- 不受支持的可靠 parallel/loop 定义明确失败。

### 21.5 Web

覆盖：

- POST 断线复用 idempotency key；
- 获得 run ID 后只重连 SSE；
- event sequence 去重和乱序保护；
- 刷新后由 REST snapshot 恢复；
- 终态关闭 SSE；
- `UNKNOWN` 不展示普通重试操作；
- 未知事件或 SSE 失败回退 REST。

## 22. 验收场景

1. 浏览器提交后在收到响应前断线，以同 key 重试，得到同一 run，Runtime 不重复启动。
2. Gateway 在启动事务提交后、worker 领取前崩溃，重启后 operation 继续投递。
3. worker lease 过期后旧 Runtime 响应返回，旧 fence 或 generation 无法写入 run、step 和 event。
4. Runtime 在多个纯节点后返回 checkpoint，Gateway 重启后从 `next_node_id` 恢复，不重跑已确认边界。
5. wait 持久化后所有服务重启，到期仍由 wake operation 恢复。
6. approval 暂停后不执行后续节点；批准创建 resume，拒绝终结为 `FAILED`。
7. 取消与远端成功并发，最终只保留先完成条件迁移的终态，迟到结果不能覆盖。
8. 幂等写节点在回写前断线，以相同 action key 恢复；非幂等写在相同故障下进入 `UNKNOWN`。
9. SSE 断线后使用 `Last-Event-ID` 重放，无事件遗漏或重复应用；Gateway 多实例不依赖本地 channel。
10. 历史非终态 run 迁移后为 `UNKNOWN/LEGACY_STATE_UNKNOWN`，不自动执行。

## 23. 验证命令

按变更范围执行完整验证并在完成报告中附真实输出。

Gateway：

```bash
cd ai-workspace-backend
gofmt -l .
go vet ./...
go test ./...
go build ./...
```

Web：

```bash
cd ai-workspace-web
pnpm run openapi:check
pnpm exec vue-tsc --noEmit
pnpm test
pnpm build
```

Runtime：

```bash
cd ai-service
uv sync --frozen
uv run python -m unittest discover -s tests
uv run python -c "import main; print('routes:', len(main.app.routes))"
```

数据库验证包括 migration up/down、关键唯一约束、legacy 状态迁移和 `ai-workspace/sql/init.sql` 快照一致性。最终还需运行：

```bash
git diff --check
git status --short
```

## 24. 完成标准

P0-2 只有在以下条件全部满足时才可声明完成：

- 启动、dispatch、checkpoint、wait、approval、cancel 和 SSE 契约均已实现；
- Runtime 不再在 wait 中 sleep，也不会越过 approval；
- 所有 run 终态和 checkpoint 提交使用 repository 条件事务；
- operation fence 与 run generation 均有并发测试；
- 非幂等未知副作用进入 `UNKNOWN`，没有隐式自动重放；
- Gateway、Runtime、Web、OpenAPI、migration 和 `init.sql` 已同步；
- 新行为均经过可证明的 TDD 红—绿循环；
- 相关全量测试、构建与契约检查实际通过；
- 未把 parallel 分支恢复、Agent ledger、Webhook 可靠投递或分布式 Scheduler 宣称为本工作包成果。

# AI Workspace 升级后代码 Review 与生产就绪评估

[验证目录](README.md) · [升级前技术栈审计](../architecture/2026-12-19-technology-stack-upgrade-audit.md)

**审查日期** 2026-12-19　**比较范围** `e68173e..47bf629`，5 个提交，258 个文件，新增 17,967 行，删除 13,619 行。

**结论：暂不通过生产就绪验收。** 升级主体已落地，双库隔离、容器运行和 mTLS 就绪检查通过。优先修复测试清库风险、评测持久化、迁移权限、日志脱敏、首次发送竞态和索引写入一致性。

本文归档上轮只读评估。保存时 HEAD 已前进至 `aa0d9e8`，后续提交涉及 LF、Biome 和 CI 的 pnpm/action-setup，未纳入本次审查。行号以 `47bf629` 为准。发现包含升级兼容问题和仍存在的旧问题，不能全部归因为升级引入。

## 1. 发现汇总

| 优先级 | 编号 | 数量 | 处置 |
|---|---|---:|---|
| P0 | 01 | 1 | 隔离有破坏性的测试，禁止连接业务库 |
| P1 | 02–07 | 6 | 核心功能和权限边界，发布前优先修复 |
| P2 | 08–15 | 8 | 一致性、兼容性、性能和部署流程 |
| 补充 | A–C | 3 | 工具函数与健康检查边界，单独跟踪 |

按原报告逐项编号复核，正式发现共 **15 项**。原对话汇总漏计一项 P2，本文已更正。严重程度反映潜在影响，不代表已发生数据损失。

## 2. P0 数据保护

### 01. 集成测试可能删除误连接的业务数据

[Go 测试入口](../../ai-workspace-backend/internal/repository/postgres_integration_test.go#L25) 仅确认 `TEST_POSTGRES_DSN` 非空，随后执行完整 down、up，结束时再次 down。[回退脚本](../../ai-workspace-backend/migrations_postgres/000001_init_core.down.sql) 涉及 48 张业务表。若误配已登记版本的业务库 migrator 连接，测试可删除业务表。

[Python 清理逻辑](../../ai-service/tests/test_pgvector_repository.py#L301) 按固定 ID 990001–990004 删除记忆，未限定用户或向量空间。[删除实现](../../ai-service/app/vectorstore/pgvector_repository.py#L573) 在缺少这两个条件时会匹配所有同 ID 记录。

**修复与验收** 使用 Testcontainers 或本次运行独占的临时 Database。拒绝既有业务库，只清理测试创建的对象，Memory 清理绑定用户和空间。CI 启动隔离数据库并确认集成测试没有跳过。审查中未对现有库执行上述测试。

## 3. P1 核心功能与安全边界

### 02. Evaluation 创建用例与实验时可能向 JSONB 写入空字符串

[表单](../../ai-workspace-web/src/pages/evaluation/EvalDatasetPage.tsx#L137) 将输入、期望输出和标签 trim 后提交。[Go 模型](../../ai-workspace-backend/internal/model/eval.go#L17) 使用 string，[Repository](../../ai-workspace-backend/internal/repository/eval.go#L175) 直接 Create。[实验创建](../../ai-workspace-backend/internal/service/eval.go#L181) 初始化 Config，Summary 可能仍为空串。对应 [DDL](../../ai-workspace-backend/migrations_postgres/000001_init_core.up.sql#L762) 为 JSONB。

PG 18.7 实测 `pg_input_is_valid('', 'jsonb')` 为 false。即使 input 合法，可选空字段仍可能使创建失败。应在服务端明确普通文本和结构化输入的转换规则，校验必填 JSON，可选缺失使用 SQL NULL 或合法 JSON null，服务端初始化 Summary。保留外部字段类型，补真实库 CRUD 测试。未实际提交业务表单。

### 03. Evaluation Result 时间类型与数据库不匹配

[EvalResult.CreateTime](../../ai-workspace-backend/internal/model/eval.go#L51) 使用 int64 和 autoCreateTime:milli，[数据库列](../../ai-workspace-backend/migrations_postgres/000001_init_core.up.sql#L798) 为 TIMESTAMPTZ。系统目录确认了列类型，合成 Unix 毫秒字符串无法直接解析成该类型。[批量保存结果](../../ai-workspace-backend/internal/repository/eval.go#L59) 可能在 Runtime 已完成付费调用后失败，读取报告也有扫描类型风险。

持久化字段改用 time.Time，外部 DTO 按原契约转换 UnixMilli。真实库覆盖完成实验、读取报告、实验对比。未运行完整评测。

### 04. core_app 能修改迁移元数据

[初始化脚本](../../database/sql/postgres-init/01-init-databases-and-roles.sh#L86) 的默认表权限覆盖 core.schema_migrations。通过 has_table_privilege 实测，core_app 对该表的 INSERT、UPDATE、DELETE **均为 true**，可改变 version 和 dirty。

将迁移元数据放入专用 Schema 或显式撤销应用角色的写权限。既有库通过新的受控迁移修复，保留已发布基线。验收要求三个权限均为 false，migrator 仍可正常升级。

### 05. GORM 生产日志可能输出业务参数

[数据库初始化](../../ai-workspace-backend/pkg/database/database.go#L51) 使用 logger.Info，未启用 ParameterizedQueries。200ms SlowThreshold 不会屏蔽普通 Info SQL。聊天、Memory、MCP 配置、Workflow 输入输出和 Webhook 内容可能进入 stdout。依据为代码检查，未读取真实业务日志。

生产使用 Warn 和 ParameterizedQueries，保留慢查询诊断。用合成敏感字段确认普通、慢查询、错误路径均不输出正文或凭据。

### 06. Chat / RAG 首次发送期间切换会话会被旧请求抢回

[共享 Hook](../../ai-workspace-web/src/features/conversation/useConversationWorkspace.ts#L365) 在等待 createSession 期间未绑定完整工作区代次、用户身份和卸载状态。返回后会更新缓存、重设活动会话并启动 SSE。RAG 的 KB 检查不能覆盖同 KB 内切换。[流启动](../../ai-workspace-web/src/features/conversation/useConversationWorkspace.ts#L282) 读取最新 optionsRef，[Chat 参数](../../ai-workspace-web/src/pages/ChatPage.tsx#L78) 可能使用发送后才更改的联网或记忆选项。

```mermaid
sequenceDiagram
    participant U as 用户
    participant W as Web
    participant G as Gateway
    U->>W: 在空白会话 A 发送
    W->>G: 创建 A
    U->>W: 切换到 B
    W->>G: 加载 B 的历史
    G-->>W: 返回 B 历史
    G-->>W: 迟到的 A 创建响应
    W->>W: 将活动会话重新设为 A
    W->>G: 启动 A 的 SSE
```

冻结发送配置并捕获工作区代次、用户版本。切换、注销、卸载、重置时使旧请求失效。缓存写入和启动 SSE 前再次核对。用可控延迟覆盖切换 B、卸载、跨用户和开关变动。源码确认风险，未做浏览器复现。

### 07. pgvector 拒绝写入后 KB 构建仍报告成功

[Repository](../../ai-service/app/vectorstore/pgvector_repository.py#L264) 对冲突更新检查 fencing_token 并返回真实更新行数。[构建服务](../../ai-service/app/embedding/service.py#L328) 忽略返回值，继续提交关键词和图索引，以计划批量大小累计切片数。

内存模拟返回 0 条写入，观察到 **status=success、chunk_count=1、MeiliSearch 调用 1 次、Graph 调用 1 次**。模拟确认了调用行为，不能据此断定线上索引已被覆盖。Gateway 最终发布检查无法撤销其他索引已执行的写入。

逐批核对接受数量，过期或部分拒绝立即中止，禁止后续索引发布。增加文档版本级保护，防止旧任务插入较新任务没有的尾部切片。回归同版本不同 Fence、部分拒绝和迟到写入。

## 4. P2 数据一致性与运维

### 08. Workflow 快照的数字表示变化导致 Hash 冲突

[Go 定义规范化](../../ai-workspace-backend/internal/service/workflow.go#L485) 使用 UseNumber 保留数字字面量。[消费者](../../ai-workspace-backend/internal/service/workflow_async_operation_consumer.go#L313) 已处理空格和键顺序，但 JSONB 会改变部分数字表示。实际 PG 将 1e-7 输出为 0.0000001，使用两种快照在 [Runtime 校验器](../../ai-service/app/workflow/engine.py#L80) 中模拟触发 WorkflowExecutionError。

保存创建时的不可变规范文本，或统一数字规范化。禁止读取时直接覆盖原始 Hash。回归科学计数法、普通小数、键重排和真实定义变更。

### 09. HNSW Helper 的表达式与查询不匹配

[索引定义](../../ai-service/migrations_vector/000001_init_vector.sql#L98) 使用 embedding::vector(n)，[KB](../../ai-service/app/vectorstore/pgvector_repository.py#L331) 和 [Memory](../../ai-service/app/vectorstore/pgvector_repository.py#L538) 查询按未转换的 embedding 排序。当前实库只有普通索引，Exact 优先符合原方案；将来创建表达式索引后仍可能走 Exact。

按可信空间维度对齐转换表达式和部分索引谓词，在隔离环境用 EXPLAIN (ANALYZE, BUFFERS)、Recall@K、P95 验证 KB、Memory 和 active_versions 过滤。

### 10. Embedding Space 可能合并不兼容的向量

[标识生成](../../ai-service/app/vectorstore/pgvector_repository.py#L35) 仅取 hostname。[已有空间校验](../../ai-service/app/vectorstore/pgvector_repository.py#L181) 只核对维度。合成端点 `https://example.org/a` 与 `https://example.org:8443/b` 在相同模型和维度下均生成 `example.org:test:d4:v1`。

使用稳定部署标识，核对 provider、model、修订、归一化、预处理、维度和距离度量。显式覆盖 Space ID 也要检查。切换未建索引的空间时应能诊断。

### 11. 重新启用 Memory 可能覆盖其他标签页的更新

[前端](../../ai-workspace-web/src/pages/MemoryPage.tsx#L138) 将旧列表的内容、scope、来源和 status 全量 PUT，并用类型断言绕过未声明字段。[服务端](../../ai-workspace-backend/internal/service/memory.go#L108) 对传入对象执行 Save。B 标签页保存新内容后，A 点击重新启用可恢复旧内容和旧作用域，并据此重建向量。

提供只切换状态的原子操作，按最新归属记录重建向量，或在现有 PUT 上增加版本条件与冲突处理。补双标签回归。

### 12. 用户名大小写语义变化

[用户名查重和登录](../../ai-workspace-backend/internal/repository/user.go#L44) 使用等值比较，[唯一约束](../../ai-workspace-backend/migrations_postgres/000001_init_core.up.sql#L482) 覆盖 username、deleted。旧 MySQL Collation 大小写不敏感，当前 PG 为 en_US.utf8，实测 Alice 与 alice 不相等。可能出现原登录方式失败或同名大小写变体并存。

确认产品身份规则。要求保持兼容时，先查历史冲突，再统一查重、登录及唯一索引的规范化逻辑，覆盖软删重建。

### 13. 新环境迁移命令与快照初始化存在断点

[部署指南](../operations/deployment.md#L38) 建议在宿主使用 config.docker.yaml 执行迁移。[CLI](../../ai-workspace-backend/cmd/migrate/main.go#L29) 走完整 [release 配置校验](../../ai-workspace-backend/internal/config/config.go#L163)，还依赖 JWT、加密密钥、MinIO 和容器内 mTLS 证书路径。仅准备 migrator 凭据无法直接执行。

另一条 [初始化快照](../../database/sql/init_postgres.sql) 路径未登记迁移版本，后续首次 up 可能重复建表并进入 dirty。当前部署已登记 v1，未观察到该故障。建议提供迁移专用 DSN 校验，以版本化迁移为主；已有快照库先校验结构再受控登记基线。

### 14. Compose 将原始数据库密码拼入 URL

[Gateway](../../docker-compose.app.yml#L18) 与 [Runtime](../../docker-compose.app.yml#L49) 直接插入密码，/、?、#、% 等保留字符可能改变解析结果。初始化角色使用原始密码，直接预编码共享环境变量也会影响建库。分离连接参数，由客户端构造 DSN；使用合成保留字符验证初始化和连接。

### 15. 每日统计把未知 Token 表示成零

[聚合](../../ai-workspace-backend/internal/repository/usage.go#L55) 以 COALESCE(SUM(cm.token_count), 0) 汇总，[集成测试](../../ai-workspace-backend/internal/repository/postgres_integration_test.go#L353) 也断言全缺失时为 0。全缺失与真实零不可区分，部分缺失也没有标记。保留已知合计并增加未知数量或完整性标记，同步 Dashboard。LLM 调用日志的 unknownCalls 属于另一条统计路径。

## 5. 补充边界问题

- **A · SSE 超时。** [with_keepalive](../../ai-service/app/utils/sse.py#L25) 把底层任务抛出的 TimeoutError 当作等待超时。合成生成器立即失败，连续三次读取均得到 keepalive。应区分已完成任务并传播原异常。当前 Agent 包装器会捕获多数业务异常，未证明线上必现。
- **B · 零向量。** [向量校验](../../ai-service/app/vectorstore/pgvector_repository.py#L25) 只检查形状和有限值。实测零向量与非零向量的 cosine distance 为 NaN，查询会丢弃非有限结果。应在写入和查询时拒绝 cosine 零范数向量。
- **C · 就绪探针。** [Runtime readiness](../../ai-service/app/health.py) 通过连接池 SELECT 1 不能确认表已初始化。建议验证 embedding_spaces、kb_chunks、memory_vectors 及必要访问权限，区分进程存活、数据库就绪和模型端到端可用。

## 6. 实际运行状态与验证证据

| 检查 | 审查时结果 |
|---|---|
| Compose | aiworkspace 运行 8 个容器，PostgreSQL、Gateway、Runtime、Proxy、Web、Redis Healthy；MinIO、MeiliSearch Running，无健康状态 |
| 数据库 | PostgreSQL 18.7，core 共 49 张表，含迁移表；version=1，dirty=false；workspace_vector 的 vector 扩展 1.0.0 |
| 角色隔离 | vector_app 不能连接 workspace_core，core_app 不能连接 workspace_vector；迁移表写权限异常见 04 |
| 向量索引 | embedding_spaces 主键；kb_chunks 主键、唯一、active、GC；memory_vectors 主键、唯一、scope、memory_id；无 HNSW |
| Runtime | 容器 Python 3.14.11；Gateway 携客户端证书经 mTLS 请求 ready，返回 code=200、message=ready |
| Go | repository、service、migration 三包通过，migration 命中缓存；模块缓存写入权限警告未影响退出码。显式清空测试 DSN |
| Python | 本地 3.14.2，44 项中 42 通过、2 项真实 pgvector 集成测试跳过 |
| Web | 本地 Node 26.13.1，CI 目标 26.15.1；OpenAPI 检查通过 34 paths、28 schemas；Vitest 会话组件 10 项通过 |
| Git | git diff --check e68173e..HEAD 在审查时无错误，git status --short 未列出改动，用户 Git ignore 和 pytest 缓存有访问警告 |

审查时分别在对应服务目录执行以下命令。真实库测试保持禁用，在完成第 01 项前不要向测试提供业务库 DSN。

```powershell
# ai-workspace-backend
$env:TEST_POSTGRES_DSN=''
go test ./internal/repository ./internal/service ./internal/migration

# ai-service，TEST_PGVECTOR_DSN 未设置
.\.venv\Scripts\python.exe -B -m unittest tests.test_p0_fixes tests.test_health tests.test_pgvector_repository tests.test_hybrid_search tests.test_memory tests.test_kb_version_fencing

# ai-workspace-web
node ../scripts/check-openapi-contract.mjs
node node_modules/vitest/vitest.mjs run src/features/conversation/__tests__/conversation.spec.tsx
```

**未完成的验收** 包括全量测试与构建、隔离 PG 集成测试、真实 Evaluation、浏览器竞态、多用户 Memory 并发、生产规模检索质量、HNSW 计划与性能、备份恢复、旧库历史数据完整性和全量依赖安全扫描。运行状态和针对性测试不能代替这些验收。

## 7. 建议修复与复验顺序

1. **保护数据。** 隔离测试库，收回迁移表权限，开启日志参数脱敏。用最小权限角色断言和合成日志验证。
2. **恢复核心功能。** 修正 Evaluation JSONB 和时间映射，补真实 PG 实验闭环；让 KB 拒绝过期写入并停止后续索引更新。
3. **保证一致性。** 补会话代次、Memory 并发更新、Workflow 数字快照、向量空间、用户名兼容及未知用量回归。
4. **补齐交付验证。** 修复初始化与 DSN，验证 HNSW、零向量、SSE 和 readiness，将隔离数据库纳入 CI，完成浏览器、性能和恢复演练。

本次评估只读检查代码、容器和系统目录，并运行针对性测试及合成实验。没有对现有数据库执行迁移、删除数据或重新部署。后续修复应以新提交及对应验证结果单独记录。

# P0-1c KB 版本栅栏与索引可见性设计

## 背景

P0-0 已建立通用 `AsyncOperation` 控制平面，P0-1a 已将 KB 文档事实与 build/delete intent 原子落库，P0-1b 已用 lease、owner、fence token 和可恢复 consumer 保护 MySQL 状态迁移。

当前剩余缺口位于外部投影：Go 没有向 FastAPI 传播 operation/version/fence；FastAPI build 会先按文档删除旧索引；Chroma 与 MeiliSearch chunk ID 不含版本；RAG 不过滤 active version；delete 只按文档清理。因此失去 lease 的旧 worker 仍可能删除或覆盖新索引，而 MySQL 无法阻止已经发生的外部副作用。

P0-1c 的目标不是跨 MySQL、ChromaDB、MeiliSearch 和 Neo4j 实现数学 exactly-once，而是以 MySQL 为唯一事实源，通过版本化写入、受 fence 保护的可见性切换、严格检索过滤和可恢复清理达到 effectively-once 的可见性语义。

## 目标与非目标

### 目标

1. Go 向 FastAPI embedding build/delete 传播 `operation_id`、`content_version` 和 `fencing_token`。
2. 新版本索引与旧版本使用不同 storage ID，build 不再预删 active 索引。
3. MySQL 在现有 operation 完成事务内原子切换文档 active version。
4. Chroma、MeiliSearch 和可选 Neo4j 只返回 active content version。
5. 文档删除清理全部版本；版本 GC 只清理指定非 active 版本。
6. rebuild 失败时旧 active version 继续可用。
7. 兼容已有无版本 metadata 的 legacy version 1 索引。
8. 保持浏览器 API、OpenAPI 和 SSE 帧不变；新增字段只属于 Go→FastAPI 内部契约。

### 非目标

1. 不让 FastAPI 访问 MySQL或建立第二套业务数据库。
2. 不承诺 FastAPI 仅凭请求中的 fence token 判断 lease 是否仍有效。
3. 不在本阶段引入每文档或每版本独立 Chroma collection / MeiliSearch index。
4. 不在升级时强制同步重建全部历史文档。
5. 不把外部索引调用放入 MySQL transaction。

## 方案选择

采用 **MySQL 权威 active version + Go 请求时传播可见性**。

未采用的方案：

- **Chroma manifest**：无法与 chunk 批量写入原子提交，也无法可靠执行 fence CAS，会形成第二事实源。
- **每版本物理 collection/index**：会造成 collection/index 数量膨胀，RAG 跨文档查询需要高扇出，超出 P0-1c 的最小闭环。

## 事实模型

### KbDocument

在 `kb_document` 墘加：

```go
ActiveVersion int64
```

数据库定义：

```sql
active_version bigint NOT NULL DEFAULT 0
```

字段语义：

| 字段 | 含义 |
|---|---|
| `DesiredVersion` | 最新业务意图版本 |
| `IndexedVersion` | 最近由 Go 确认完整写入的版本 |
| `ActiveVersion` | RAG 当前允许读取的版本；`0` 表示无可检索版本 |

正常 build 成功时 `IndexedVersion` 与 `ActiveVersion` 同时推进。二者保持独立，以支持 staged build、失败后继续服务旧版本、未来回滚及延迟激活。

### Migration

新增下一号 migration `000013`，不修改 `000012`：

1. 添加 `active_version`；
2. 对 `indexed_version > 0` 的历史文档回填 `active_version = indexed_version`；
3. 对升级前 `DONE` 且 `indexed_version = 0` 的 legacy 文档回填 `active_version = 1`；
4. down migration 只移除 `active_version`。

同步 GORM model、repository、migration up/down、`ai-workspace/sql/init.sql` 与测试。

## Build 内部契约

### 请求

operation consumer 发出的请求：

```json
{
  "document_id": "42",
  "kb_id": "7",
  "file_path": "kb/7/file.pdf",
  "file_name": "file.pdf",
  "operation_id": "123",
  "content_version": 2,
  "fencing_token": 1
}
```

字段来源固定为：

| 字段 | 来源 |
|---|---|
| `operation_id` | `AsyncOperation.ID` |
| `content_version` | `kbBuildOperationPayload.TargetVersion` |
| `fencing_token` | 当前 claim 后的 `AsyncOperation.FenceToken` |

`fencing_token` 不写入 operation payload，因为它在每次 claim 时动态递增。

P0-1c 安全路径要求三个字段完整存在。遗留非 operation build helper 不得作为生产 dispatch 路径，也不得伪造 operation/fence。

### FastAPI build 行为

FastAPI 按以下顺序执行：

1. 验证 embedding 配置；
2. 下载、解析、切片；
3. 使用版本化 storage ID；
4. 分批写入 Chroma；
5. 写入 MeiliSearch；
6. best-effort 写入可选 Neo4j；
7. 完成基本完整性检查后返回 Go。

build 不再在开始时按 `document_id` 删除所有现有索引。为保证同一 target version 在部分写入后重新执行时不会保留旧 chunk，Go 只允许 `target_version != active_version` 的 build 进入 FastAPI；FastAPI 在配置验证、下载和切片完成后、首批写入前，按 `document_id + content_version` 精确清理该 inactive target version 在 Chroma、MeiliSearch 和 Neo4j 的残留。该步骤不得删除其它版本，任一投影无法确认精确清理完成时 build 失败。

版本化 chunk ID 统一为：

```text
{document_id}:{content_version}:{chunk_index}
```

Chroma metadata、MeiliSearch document、Neo4j 节点/关系至少保存：

```text
kb_id
document_id
content_version
operation_id
fencing_token
chunk_id
chunk_index
```

页码、Sheet、offset、quote、source kind、OCR、实体与关系等现有精确引用字段必须无损保留。

已经写入外部索引但尚未成为 MySQL `ActiveVersion` 的数据天然属于 staged/inactive 数据，不额外增加外部 `staged` 状态字段。

## Publish 与事务边界

外部索引写入发生在 MySQL 完成 transaction 之前，避免长耗时 I/O 占用数据库事务。

FastAPI 返回后，沿用 `CompleteEmbeddingBuildOperation` 作为唯一 publish 点，并在同一 transaction 中：

1. 锁定并验证 operation：`RUNNING + lease_owner + fence_token + lease_until > now`；
2. 锁定并验证 document：ID、KB、`desired_version`、非 `DELETING`；
3. 验证 KB 为 `ACTIVE`；
4. 替换 MySQL chunk/entity/relation metadata；
5. 设置 `indexed_version = target_version`；
6. 设置 `active_version = target_version`；
7. 设置 document `DONE`；
8. 设置 task `SUCCESS`；
9. 设置 operation `SUCCEEDED`。

任意条件失效或 transaction 任一步失败时全部回滚，`ActiveVersion` 不变。外部新版本此时只是不可见孤儿，由后续 GC/对账清理。

build 失败、lease 丢失、版本过期、document 删除或 KB 删除均不得清空或推进 `ActiveVersion`。rebuild 期间即使 document 状态为 `PROCESSING` 或 `FAILED`，旧 active version 仍可继续服务。

## RAG active-version 契约

### Go 侧

在验证用户对 KB 的归属后，由 repository 查询：

```sql
SELECT id, active_version
FROM kb_document
WHERE kb_id = ?
  AND active_version > 0
  AND status <> 'DELETING'
```

不能只查询 `DONE`，否则 rebuild 的 `PROCESSING/FAILED` 状态会错误隐藏仍有效的旧版本。

Go→FastAPI RAG 请求增加内部字段：

```json
{
  "active_versions": {
    "42": 2,
    "43": 1
  }
}
```

该字段不由浏览器提供，也不回传浏览器。

### Chroma

向量候选必须满足：

```text
metadata.document_id = document_id
AND metadata.content_version = active_versions[document_id]
```

对大量文档，将映射分批转换为 OR filter，按批查询后合并并截取候选。禁止只做一次固定 `top_k` 粗召回后过滤，因为旧版本可能占满候选，导致 active 版本召回不足。

### MeiliSearch

1. 将 `content_version` 加入 filterable attributes；
2. 查询应用 `document_id + content_version` 组合过滤；
3. 多批过滤结果合并后进入 RRF；
4. MeiliSearch 不可用时保持现有纯向量降级。

### Neo4j

Neo4j 保持可选投影，但不能返回陈旧候选：

1. 节点和关系保存 `content_version`；
2. build 不按文档无版本覆盖当前图；
3. Graph RAG 按 active-version 映射过滤；
4. 无法应用版本过滤或 Neo4j 不可用时降级为空图候选，而不是返回未过滤数据。

RRF 使用各投影一致的版本化 `chunk_id` 融合。

## Legacy 索引兼容

已有索引的 chunk ID 为 `{document_id}_{chunk_index}`，metadata 没有 `content_version`。

兼容规则：

1. migration 将 legacy `DONE` 文档的 `ActiveVersion` 回填为 `1`；
2. 检索把缺少 `content_version` 的 legacy chunk 解释为 version `1`；
3. 仅当文档 `ActiveVersion == 1` 时允许召回 legacy chunk；
4. 成功切换至 version `2+` 后 legacy chunk 自动不可见；
5. version 1 GC 同时清理带 `content_version=1` 的新格式数据和缺少版本字段的 legacy 数据；
6. 所有新写入必须携带完整版本 metadata，不继续产生 legacy 数据。

## 删除协议

FastAPI delete DTO 区分文档全量删除与版本 GC。

### 文档逻辑删除

单文档删除和 KB 级 lifecycle 删除统一收敛到 `KB_DOCUMENT_DELETE` operation。KB lifecycle 不再直接调用 FastAPI 或 MinIO：它先为每个文档原子标记 `DELETING` 并创建/复用文档 delete intent，等待文档 consumer 完成外部索引、MinIO 和 MySQL document cascade 后，才删除空 KB。由此所有带 `document_id` 的 FastAPI delete 请求都有真实 operation ID、owner lease 和 fence；整库 collection cleanup 仅保留给不携带 `document_id` 的独立兼容请求。

文档已经进入 `DELETING` 后发送：

```json
{
  "document_id": "42",
  "kb_id": "7",
  "operation_id": "456",
  "fencing_token": 2,
  "delete_all_versions": true
}
```

执行顺序保持：

```text
Chroma/MeiliSearch/Neo4j 全版本清理
→ MinIO delete
→ MySQL document cascade
→ operation SUCCEEDED
```

外部清理按“目标已不存在即成功”支持重试。删除不存在的 Chroma collection 不得创建空 collection；真实连接、鉴权和服务端错误不得静默当成成功。

已进入 `DELETING` 的文档不再出现在 Go 传播的 active-version 映射中，因此失去 lease 的旧 build 即使最终写入孤儿索引，也不可被 RAG 召回。删除 operation 的重试及对账负责再次清理。

### 版本 GC

active version 从旧版本切换成功后，在同一 MySQL publish transaction 中创建稳定 GC intent：

```text
kb-document-index-gc:{document_id}:v{old_version}
```

operation 类型：

```text
KB_DOCUMENT_INDEX_GC
```

GC payload 至少包含：

```json
{
  "document_id": "42",
  "kb_id": "7",
  "content_version": 1
}
```

GC consumer 调用外部删除前必须重新检查：

```text
document.active_version != payload.content_version
```

发送给 FastAPI：

```json
{
  "document_id": "42",
  "kb_id": "7",
  "content_version": 1,
  "operation_id": "789",
  "fencing_token": 1,
  "delete_all_versions": false
}
```

FastAPI 只删除目标版本。legacy version 1 GC 同时删除无 `content_version` 的旧格式数据。

GC 失败不回滚已经成功的 active-version 切换；operation 保留并受控重试，由投影对账兜底。若旧 active version 为 `0`，不创建 GC intent。

## 多投影完成与降级语义

- Chroma 是主检索依赖，写入失败则 build 失败。
- MeiliSearch 和 Neo4j 保持可选降级，但所有返回候选必须执行版本过滤。
- 可选投影写入失败不阻止主 build publish；相应查询支路为空，由后续投影对账恢复。
- MeiliSearch settings/update/delete/upsert 返回异步 task。凡后续步骤依赖执行顺序时，必须等待 task 成功终态，不能把 HTTP `202` 视为完成。普通 MeiliSearch create/settings/upsert 失败按可选投影语义记录并继续主向量 build；同版本精确清理、文档全版本删除和 GC 删除失败则必须向上返回，防止旧 target-version 残留或错误完成 delete operation。
- Chroma 分批写入失败留下的 inactive partial version不影响 active 检索，由 GC/对账清理。
- 文档 delete 必须尝试清理 Chroma 与 MeiliSearch；Neo4j 作为可选投影按失败降级记录诊断，但不得泄露旧版本候选。

## Fence 的边界

`operation_id` 和 `fencing_token` 在外部投影中用于：

- 审计和诊断；
- 区分同一 operation 的不同 claim attempt；
- 精确识别 staged/孤儿数据；
- 支持后续投影对账和定向清理。

FastAPI 不访问 MySQL，因此不能仅凭请求中的 token 判断 fence 是否已过期。真正的 publish 权威仍是 Go/MySQL transaction 中的 operation ID、owner、fence、lease deadline 和 desired version CAS。

因此 P0-1c 保证的是：陈旧 worker 可能留下不可见 staged 数据，但不能切换 MySQL active version，也不能通过正常 RAG 查询重新暴露旧版本。

## 故障场景

| 场景 | 结果 |
|---|---|
| build 写入 Chroma 前失败 | 旧 active version 保持可用 |
| Chroma 分批写入后失败 | 部分新版本不可见，等待 GC/对账 |
| FastAPI 成功后 Go 丢失 lease | 新版本不可见，旧 active version 保持 |
| stale build 在新版本后返回 | MySQL publish 被 fence/version CAS 拒绝；其版本不可见 |
| rebuild 失败 | document 可为 `FAILED`，旧 active version继续服务 |
| MeiliSearch/Neo4j 写失败 | 主向量版本可发布；失败支路降级为空 |
| GC 失败 | active 版本不回滚，旧版本继续不可见，GC operation 重试 |
| document delete 中途失败 | `DELETING` 事实与 operation 锚点保留，RAG 不召回该文档 |
| legacy 文档未重建 | active version 1 可继续召回 legacy chunk |

## 部署与兼容边界

新 Runtime 会强制 build/delete/RAG 内部字段，旧 Gateway 无法调用；新 Gateway 指向旧 Runtime 时，旧 Pydantic DTO 可能忽略额外字段并继续无版本写入。因此 P0-1c 必须按 Gateway+Runtime 服务对 blue-green 部署：migration 13 先执行，在隔离环境验证新服务对，再原子切换入口流量；禁止交叉连接新旧组件。若平台不支持服务对级原子切换，本版本不得滚动上线，也不得通过放宽 DTO 或关闭过滤降级。

## 测试设计

所有行为变更按红—绿—重构执行。

### Go repository

1. migration 与 `init.sql` 包含 `active_version` 且回填语义正确；
2. operation 完成 transaction 原子切换 `ActiveVersion`；
3. stale desired version 不切换；
4. lease/owner/fence 失效不切换；
5. metadata/task/operation 任一步失败时 active version 回滚；
6. publish 从旧 active version 切换时原子创建稳定 GC intent；
7. GC repository 校验目标版本不是当前 active version；
8. 查询 active-version map 排除 `DELETING` 和 `active_version=0`，但保留 `PROCESSING/FAILED` 文档。

### Go service/consumer

1. build 请求准确传播 operation ID、content version、fence token；
2. legacy helper 不进入受保护生产 dispatch；
3. build 成功切换 active version；
4. build 失败与 ownership loss 保留旧 active version；
5. delete 请求传播 operation/fence 与 `delete_all_versions=true`；
6. GC 只清理指定非 active 版本；
7. GC target 成为 active 时终止，不调用 FastAPI；
8. RAG 请求携带 repository 生成的 active-version map。

### AI Runtime embedding/vectorstore

1. DTO 要求完整 operation/version/fence；
2. chunk ID 包含 content version；
3. Chroma、Meili、Neo4j metadata 保存版本三元组；
4. v2 build 不预删、不覆盖 v1；
5. partial build 不改变 active 检索；
6. version delete 不删除其它版本；
7. version 1 delete 同时清理 legacy 数据；
8. 全版本 delete 清理所有投影；
9. 删除不存在的 Chroma collection 不创建 collection；
10. Chroma 删除真实错误向上返回；
11. Meili 异步 task 完成语义受测试覆盖。

### AI Runtime RAG

1. 同文档 v1/v2 共存时只召回 active 版本；
2. active 从 v1 切换到 v2 后候选同步切换；
3. `active_version=0` 的文档不召回；
4. legacy chunk 仅在 active version 1 时召回；
5. Chroma 与 Meili 两条支路都不能返回非 active 版本；
6. Graph 候选无法版本过滤时降级为空；
7. 多批 active-version filter 不因旧候选占位而降低 active 召回；
8. source metadata 和 SSE 帧保持现有契约。

## 验证命令

### Gateway

```bash
cd ai-workspace-backend
gofmt -l <本轮变更 Go 文件>
go vet ./...
go test ./...
go build ./...
```

由于仓库存在任务范围外的历史未格式化 Go 文件，不批量执行 `gofmt -w .`；最终报告同时给出全仓 `gofmt -l .` 的真实结果与本轮文件门禁结果。

### AI Runtime

```bash
cd ai-service
uv sync --frozen
uv run python -m unittest discover -s tests
uv run python -c "import main; print('routes:', len(main.app.routes))"
```

### Repository root

```bash
git diff --check
```

## 完成标准

1. MySQL 是唯一 active-version 事实源；
2. staged build 不破坏旧 active 版本；
3. operation 完成 transaction 是唯一 publish 点；
4. Chroma、MeiliSearch、Neo4j 都不能绕过 active-version filter；
5. delete 和 GC 不会误删当前 active 版本；
6. legacy version 1 文档在迁移后保持可检索；
7. 浏览器 API、OpenAPI 和 SSE 帧无变化；
8. 新行为有红—绿测试证据，相关全量验证通过；
9. 不覆盖 P0-0/P0-1a/P0-1b 既有未提交修改；
10. 未经用户明确要求不 commit 或 push。

# P0-1c KB 版本栅栏与索引可见性实现计划

> **面向 AI 代理的工作者：** 必需子技能：使用 `superpowers:subagent-driven-development`（推荐）或 `superpowers:executing-plans` 逐任务实现此计划。步骤使用复选框（`- [ ]`）语法跟踪进度。每个行为变更必须先运行红灯测试，再写生产代码。

**目标：** 以 MySQL 为唯一 active-version 事实源，为 KB build、RAG 检索和索引删除建立跨 Go、ChromaDB、MeiliSearch、Neo4j 的版本隔离与可恢复清理闭环。

**架构：** FastAPI 将每次 build 写入版本化、默认不可见的外部投影；Go 在现有 operation lease/fence 完成事务中原子推进 `active_version`。RAG 请求由 Go 传播每文档 active-version 映射，三条检索支路严格过滤；文档删除清理全部版本，GC operation 只删除指定非 active 版本。

**技术栈：** Go 1.25、GORM、MySQL migrations、Gin、FastAPI、Pydantic v2、ChromaDB 1.5.9、MeiliSearch HTTP API、Neo4j、Python `unittest`。

**设计规格：** `docs/superpowers/specs/2026-08-02-p0-1c-kb-version-fencing-design.md`

**工作树约束：** 直接在当前 `main` 工作树实施，保护 P0-0/P0-1a/P0-1b 的未提交修改。未经用户明确要求不执行 `git commit`、`git push`；下文每个“检查点”只展示本任务变更摘要和验证结果，不提交。

---

## 文件结构

### 新建

- `ai-workspace-backend/migrations/000013_kb_document_active_version.up.sql`：添加并回填 `active_version`。
- `ai-workspace-backend/migrations/000013_kb_document_active_version.down.sql`：回滚 `active_version`。
- `ai-service/tests/test_kb_version_fencing.py`：内部 DTO、版本化 build/delete 与 SSE 隔离契约。
- `ai-service/tests/test_chroma_client.py`：Chroma 不创建式删除、版本删除、active/legacy 查询。

### 修改：Gateway

- `ai-workspace-backend/internal/model/kb.go`：`ActiveVersion` 与 `KB_DOCUMENT_INDEX_GC`。
- `ai-workspace-backend/internal/migration/migration_test.go`：migration/init.sql 一致性与历史回填测试。
- `ai-workspace-backend/internal/repository/kb.go`：publish、GC intent、active-version 查询和 GC 安全检查。
- `ai-workspace-backend/internal/repository/repository_test.go`：publish 原子性、GC、active map。
- `ai-workspace-backend/internal/service/kb.go`：版本化 build DTO、active map service 入口、停用无 fence 的 legacy build dispatch。
- `ai-workspace-backend/internal/service/async_operation_consumer.go`：delete/GC DTO、领取、执行与安全终止。
- `ai-workspace-backend/internal/service/async_operation_consumer_test.go`：build/delete/GC 传播与 ownership 场景。
- `ai-workspace-backend/internal/service/testutil_test.go`：fake FastAPI 捕获 method/path/body。
- `ai-workspace-backend/internal/handler/rag.go`：向内部 RAG 请求注入权威 active map。
- `ai-workspace-backend/internal/handler/rag_test.go`：新建 RAG 内部 body、浏览器输入隔离与 SSE 回归测试。
- `ai-workspace/sql/init.sql`：全新安装 schema 同步。

### 修改：AI Runtime

- `ai-service/app/models/embedding.py`：build/delete 版本栅栏 DTO。
- `ai-service/app/models/rag.py`：必需的 `active_versions` 内部字段。
- `ai-service/app/embedding/service.py`：版本化 chunk、停止预删、投影 metadata。
- `ai-service/app/embedding/router.py`：全版本删除与指定版本 GC。
- `ai-service/app/vectorstore/chroma_client.py`：只读获取 collection、版本删除、active/legacy 查询。
- `ai-service/app/vectorstore/meili_client.py`：版本字段、filter、异步 task 终态等待。
- `ai-service/app/graphstore/neo4j_store.py`：版本化图投影、删除和 active 查询。
- `ai-service/app/rag/graph.py`：三条召回支路传播 active map。
- `ai-service/tests/test_embedding_config.py`：适配必需 build 字段。
- `ai-service/tests/test_enterprise_rag.py`：版本化 chunk、图投影、精确引用回归。
- `ai-service/tests/test_meili_client.py`：版本 filter 与 task 完成。
- `ai-service/tests/test_hybrid_search.py`：active-only 混合召回与 RRF。

### 明确不修改

- `openapi/ai-workspace.v1.yaml`：新增字段不属于浏览器 API。
- `ai-workspace-web/`：浏览器不提供也不接收 active/fence 信息。
- SSE 帧结构：`sources/token/usage/title/status/memory` 保持现状。
- `ai-workspace-backend/migrations/000012_kb_document_versioned_outbox.*`：已发布 migration 不重写。

---

## 任务 1：建立 `active_version` schema 与回填

**文件：**
- 创建：`ai-workspace-backend/migrations/000013_kb_document_active_version.up.sql`
- 创建：`ai-workspace-backend/migrations/000013_kb_document_active_version.down.sql`
- 修改：`ai-workspace-backend/internal/model/kb.go`
- 修改：`ai-workspace-backend/internal/migration/migration_test.go`
- 修改：`ai-workspace/sql/init.sql`

- [ ] **步骤 1：编写 migration 一致性红灯测试**

在 `internal/migration/migration_test.go` 添加：

```go
func TestKBActiveVersionMigrationAndInitSQLStayAligned(t *testing.T) {
    root := migrationRepoRoot(t)
    upPath := filepath.Join(root, "ai-workspace-backend", "migrations", "000013_kb_document_active_version.up.sql")
    downPath := filepath.Join(root, "ai-workspace-backend", "migrations", "000013_kb_document_active_version.down.sql")
    initPath := filepath.Join(root, "ai-workspace", "sql", "init.sql")

    up, err := os.ReadFile(upPath)
    if err != nil {
        t.Fatalf("read active-version up migration: %v", err)
    }
    down, err := os.ReadFile(downPath)
    if err != nil {
        t.Fatalf("read active-version down migration: %v", err)
    }
    initSQL, err := os.ReadFile(initPath)
    if err != nil {
        t.Fatalf("read init.sql: %v", err)
    }

    requiredUp := []string{
        "ADD COLUMN `active_version` bigint NOT NULL DEFAULT 0",
        "SET `active_version` = `indexed_version`",
        "WHERE `indexed_version` > 0",
        "SET `active_version` = 1",
        "`status` = 'DONE'",
        "`indexed_version` = 0",
    }
    for _, fragment := range requiredUp {
        if !strings.Contains(string(up), fragment) {
            t.Fatalf("up migration missing %q", fragment)
        }
    }
    if !strings.Contains(string(down), "DROP COLUMN `active_version`") {
        t.Fatal("down migration must drop active_version")
    }
    documentDDL := regexp.MustCompile("(?is)CREATE TABLE `kb_document` \\(.*?\\) ENGINE").FindString(string(initSQL))
    if !strings.Contains(documentDDL, "`active_version` bigint NOT NULL DEFAULT '0'") &&
        !strings.Contains(documentDDL, "`active_version` bigint NOT NULL DEFAULT 0") {
        t.Fatal("init.sql kb_document must define active_version default 0")
    }
}
```

- [ ] **步骤 2：运行测试，确认因 migration 缺失失败**

运行：

```bash
cd ai-workspace-backend
go test ./internal/migration -run TestKBActiveVersionMigrationAndInitSQLStayAligned -v
```

预期：`FAIL`，错误包含 `000013_kb_document_active_version.up.sql` 不存在。

- [ ] **步骤 3：添加 migration、model 和 init.sql 最小实现**

`000013_kb_document_active_version.up.sql`：

```sql
ALTER TABLE `kb_document`
  ADD COLUMN `active_version` bigint NOT NULL DEFAULT 0 COMMENT '当前允许检索的索引版本' AFTER `indexed_version`;

UPDATE `kb_document`
SET `active_version` = `indexed_version`
WHERE `indexed_version` > 0;

UPDATE `kb_document`
SET `active_version` = 1
WHERE `status` = 'DONE'
  AND `indexed_version` = 0;
```

`000013_kb_document_active_version.down.sql`：

```sql
ALTER TABLE `kb_document`
  DROP COLUMN `active_version`;
```

在 `KbDocument` 中紧随 `IndexedVersion` 添加：

```go
ActiveVersion int64 `gorm:"column:active_version;not null;default:0" json:"activeVersion"`
```

在 `ai-workspace/sql/init.sql` 的 `kb_document` DDL 中同步：

```sql
`active_version` bigint NOT NULL DEFAULT '0' COMMENT '当前允许检索的索引版本',
```

- [ ] **步骤 4：运行 migration/model 测试确认绿灯**

```bash
go test ./internal/migration ./internal/model -v
```

预期：相关 package `PASS`。

- [ ] **步骤 5：检查点**

运行 `git diff --check`，展示 schema/model/migration 变更摘要；不 commit。

---

## 任务 2：让 operation publish 原子切换 active version

**文件：**
- 修改：`ai-workspace-backend/internal/repository/kb.go`（`CompleteEmbeddingBuildOperation`、内部完成 transaction）
- 修改：`ai-workspace-backend/internal/repository/repository_test.go`

- [ ] **步骤 1：扩展成功 publish 测试**

在现有 `TestKBRepositoryCompletesCurrentEmbeddingBuildAtomically` 中让文档初始状态为：

```go
DesiredVersion: 2,
IndexedVersion: 1,
ActiveVersion: 1,
Status: model.DocStatusProcessing,
```

完成后新增断言：

```go
if gotDoc.IndexedVersion != 2 || gotDoc.ActiveVersion != 2 || gotDoc.Status != model.DocStatusDone {
    t.Fatalf("published document=%+v", gotDoc)
}
```

再新增：

```go
func TestKBRepositoryStaleOrUnownedBuildKeepsActiveVersion(t *testing.T) {
    // 建立 active_version=1、desired_version=2 的文档和 RUNNING operation。
    // 分别以 stale version、错误 owner、错误 fence 调用 CompleteEmbeddingBuildOperation。
    // 每次断言返回 conflict/未完成，active_version 仍为 1，operation 未 SUCCEEDED。
}
```

测试必须复用现有 repository test fixture 和 operation claim helper，不通过 service 手工绕过 repository。

- [ ] **步骤 2：运行红灯**

```bash
go test ./internal/repository -run 'TestKBRepository(CompletesCurrentEmbeddingBuildAtomically|StaleOrUnownedBuildKeepsActiveVersion)' -v
```

预期：成功路径因 `ActiveVersion` 仍为 `1` 失败。

- [ ] **步骤 3：在现有完成 transaction 中推进 active version**

在 document 条件更新中使用同一个 `Updates`：

```go
result := tx.Model(&model.KbDocument{}).
    Where("id = ? AND kb_id = ? AND desired_version = ? AND status <> ?", documentID, kbID, version, model.DocStatusDeleting).
    Updates(map[string]any{
        "indexed_version": version,
        "active_version":  version,
        "status":          model.DocStatusDone,
    })
```

继续检查 `RowsAffected == 1`。不得在 transaction 外单独更新 `active_version`；`FailEmbeddingBuildOperation` 不更新该字段。

- [ ] **步骤 4：增加 transaction 回滚测试**

新增：

```go
func TestKBRepositoryPublishRollbackKeepsActiveVersion(t *testing.T) {
    // 构造有效文档和 operation，但传入不存在/不匹配的 taskID，
    // 使 task SUCCESS 条件更新 RowsAffected=0。
    // 断言 transaction 返回错误，metadata 替换回滚，
    // IndexedVersion/ActiveVersion 仍为旧值，operation 仍 RUNNING。
}
```

运行确认该测试在实现完整原子性时通过；若红灯暴露部分提交，则只修复 transaction 内的行数检查，不扩展范围。

- [ ] **步骤 5：运行 repository 相关测试**

```bash
go test ./internal/repository -run 'TestKBRepository.*(EmbeddingBuild|ActiveVersion|Publish)' -v
```

预期：`PASS`。

- [ ] **步骤 6：检查点**

展示 publish transaction 变更和测试结果；不 commit。

---

## 任务 3：publish 原子创建旧版本 GC intent

**文件：**
- 修改：`ai-workspace-backend/internal/model/kb.go`
- 修改：`ai-workspace-backend/internal/repository/kb.go`
- 修改：`ai-workspace-backend/internal/repository/repository_test.go`

- [ ] **步骤 1：为 GC operation 写红灯测试**

新增：

```go
func TestKBRepositoryPublishCreatesStableGCIntent(t *testing.T) {
    // 文档 old active=1、desired=2；构造并 claim v2 build operation。
    // 调用 CompleteEmbeddingBuildOperation。
    var gc model.AsyncOperation
    err := db.Where("idempotency_key = ?", fmt.Sprintf("kb-document-index-gc:%d:v1", doc.ID)).First(&gc).Error
    if err != nil {
        t.Fatalf("find GC intent: %v", err)
    }
    if gc.OperationType != model.KBOperationDocumentIndexGC || gc.AggregateID != doc.ID {
        t.Fatalf("GC operation=%+v", gc)
    }
    wantPayload := fmt.Sprintf(`{"content_version":1,"document_id":"%d","kb_id":"%d"}`, doc.ID, doc.KbID)
    if gc.Payload != wantPayload {
        t.Fatalf("GC payload=%s want=%s", gc.Payload, wantPayload)
    }
}

func TestKBRepositoryPublishFromVersionZeroDoesNotCreateGCIntent(t *testing.T) {
    // old active=0，成功 publish v1 后断言没有 KB_DOCUMENT_INDEX_GC。
}

func TestKBRepositoryPublishRollbackDoesNotCreateGCIntent(t *testing.T) {
    // 通过无效 taskID 触发 transaction 回滚，断言 GC operation 不存在。
}
```

- [ ] **步骤 2：运行红灯**

```bash
go test ./internal/repository -run 'TestKBRepositoryPublish.*GCIntent' -v
```

预期：`FAIL`，缺少 `KBOperationDocumentIndexGC` 或找不到 GC intent。

- [ ] **步骤 3：添加 operation 常量与 payload 构造器**

在 `internal/model/kb.go`：

```go
const KBOperationDocumentIndexGC = "KB_DOCUMENT_INDEX_GC"
```

在 repository 文件内定义：

```go
type kbIndexGCOperationPayload struct {
    DocumentID     string `json:"document_id"`
    KBID           string `json:"kb_id"`
    ContentVersion int64  `json:"content_version"`
}

func newKBIndexGCOperation(documentID, kbID, version int64) (*model.AsyncOperation, error) {
    payload, err := json.Marshal(kbIndexGCOperationPayload{
        DocumentID: strconv.FormatInt(documentID, 10),
        KBID: strconv.FormatInt(kbID, 10),
        ContentVersion: version,
    })
    if err != nil {
        return nil, err
    }
    return &model.AsyncOperation{
        AggregateType: "KB_DOCUMENT",
        AggregateID: documentID,
        OperationType: model.KBOperationDocumentIndexGC,
        IdempotencyKey: fmt.Sprintf("kb-document-index-gc:%d:v%d", documentID, version),
        Payload: string(payload),
        Status: model.AsyncOperationStatusPending,
        MaxAttempts: 3,
        NextRunAt: time.Now(),
    }, nil
}
```

- [ ] **步骤 4：在 publish transaction 内创建 GC intent**

锁定 document 后先保存：

```go
oldActiveVersion := document.ActiveVersion
```

在 operation/task/document 全部条件验证完成后、transaction 返回前执行：

```go
if oldActiveVersion > 0 && oldActiveVersion != version {
    gc, err := newKBIndexGCOperation(documentID, kbID, oldActiveVersion)
    if err != nil {
        return err
    }
    if _, err := CreateOrGetAsyncOperation(ctx, tx, gc); err != nil {
        return err
    }
}
```

GC intent 必须使用同一个 `tx`。若后续调整语句顺序，仍保证任一错误使 metadata、active version、task、build operation、GC intent一起回滚。

- [ ] **步骤 5：运行 GC/publish 测试**

```bash
go test ./internal/repository -run 'TestKBRepositoryPublish.*GCIntent|TestKBRepository.*EmbeddingBuild' -v
```

预期：`PASS`。

- [ ] **步骤 6：检查点**

展示稳定 key、canonical payload 和 transaction 证据；不 commit。

---

## 任务 4：提供 active map 与 GC 防误删 repository API

**文件：**
- 修改：`ai-workspace-backend/internal/repository/kb.go`
- 修改：`ai-workspace-backend/internal/repository/repository_test.go`

- [ ] **步骤 1：为 active map 写红灯测试**

新增：

```go
func TestKBRepositoryListsActiveVersionsAcrossDocumentStatuses(t *testing.T) {
    // 同一 KB 创建：DONE/v1、PROCESSING/v1、FAILED/v2、DELETING/v1、DONE/v0。
    got, err := repo.ListActiveDocumentVersions(context.Background(), kb.ID)
    if err != nil { t.Fatal(err) }
    // 只包含 DONE/PROCESSING/FAILED 且 ActiveVersion>0；排除 DELETING 和 0。
}

func TestKBRepositoryGCRejectsCurrentActiveVersion(t *testing.T) {
    allowed, err := repo.CanDeleteDocumentIndexVersion(context.Background(), doc.ID, doc.KbID, doc.ActiveVersion)
    if err != nil { t.Fatal(err) }
    if allowed { t.Fatal("current active version must not be GC eligible") }
}

func TestKBRepositoryGCAllowsInactiveOrDeletedDocumentVersion(t *testing.T) {
    // inactive version 返回 true；文档已物理不存在也返回 true（幂等清理）。
}
```

- [ ] **步骤 2：运行红灯**

```bash
go test ./internal/repository -run 'TestKBRepository(ListsActiveVersions|GCRejects|GCAllows)' -v
```

预期：编译失败，接口方法不存在。

- [ ] **步骤 3：扩展 `KBRepository` 并实现最小查询**

接口：

```go
ListActiveDocumentVersions(ctx context.Context, kbID int64) (map[string]int64, error)
CanDeleteDocumentIndexVersion(ctx context.Context, documentID, kbID, contentVersion int64) (bool, error)
```

active map 使用 repository 内 DTO：

```go
type activeDocumentVersionRow struct {
    ID            int64
    ActiveVersion int64
}
```

查询：

```go
var rows []activeDocumentVersionRow
err := r.db.WithContext(ctx).Model(&model.KbDocument{}).
    Select("id, active_version").
    Where("kb_id = ? AND active_version > 0 AND status <> ?", kbID, model.DocStatusDeleting).
    Scan(&rows).Error
```

返回 key 必须是十进制字符串：

```go
versions[strconv.FormatInt(row.ID, 10)] = row.ActiveVersion
```

GC 检查必须验证 `kb_id` 和正版本；文档不存在视为 `true`，文档存在但 KB 不匹配返回 conflict，当前 active 版本返回 `false`。

- [ ] **步骤 4：运行 repository 测试**

```bash
go test ./internal/repository -run 'TestKBRepository(ListsActiveVersions|GCRejects|GCAllows)' -v
```

预期：`PASS`。

- [ ] **步骤 5：检查点**

展示 repository API 与状态过滤测试；不 commit。

---

## 任务 5：传播 build/delete/GC operation 契约

**文件：**
- 修改：`ai-workspace-backend/internal/service/testutil_test.go`
- 修改：`ai-workspace-backend/internal/service/kb.go`
- 修改：`ai-workspace-backend/internal/service/async_operation_consumer.go`
- 修改：`ai-workspace-backend/internal/service/async_operation_consumer_test.go`

- [ ] **步骤 1：先让 fake FastAPI 捕获请求体**

在测试 fake 中新增：

```go
type fakeAICall struct {
    Method string
    Path   string
    Body   any
}
```

保留现有 endpoint 断言兼容字段，并新增 `requests []fakeAICall` 供 body 断言。`PostForDataWithTimeout` 和 `SendMethod` 在 mutex 下深拷贝/保存 body，避免异步测试数据竞争。

- [ ] **步骤 2：编写 build 传播红灯测试**

扩展 `TestKBAsyncOperationConsumerBuildsDocumentAndFinishesOperation`：

```go
call := ai.lastRequest(t)
body := call.Body.(map[string]any)
if body["operation_id"] != strconv.FormatInt(op.ID, 10) {
    t.Fatalf("operation_id=%v", body["operation_id"])
}
if body["content_version"] != doc.DesiredVersion {
    t.Fatalf("content_version=%v", body["content_version"])
}
if body["fencing_token"] != int64(1) {
    t.Fatalf("fencing_token=%v", body["fencing_token"])
}
```

不要把预期 fence 写死为 operation 创建时的 `0`；断言 claim 后值。

- [ ] **步骤 3：运行 build 红灯**

```bash
go test ./internal/service -run TestKBAsyncOperationConsumerBuildsDocumentAndFinishesOperation -v
```

预期：`FAIL`，body 缺少三字段。

- [ ] **步骤 4：把 operation dispatch 显式传入 build body**

在 `executeEmbeddingBuildWithCompletion` 增加仅 operation 路径使用的参数：

```go
type embeddingBuildDispatch struct {
    OperationID    int64
    ContentVersion int64
    FencingToken   int64
}
```

`executeEmbeddingBuildOperation` 构造：

```go
dispatch := &embeddingBuildDispatch{
    OperationID: op.ID,
    ContentVersion: payload.TargetVersion,
    FencingToken: op.FenceToken,
}
```

仅当 `dispatch != nil` 时加入：

```go
body["operation_id"] = strconv.FormatInt(dispatch.OperationID, 10)
body["content_version"] = dispatch.ContentVersion
body["fencing_token"] = dispatch.FencingToken
```

受保护生产 consumer 必须总是传非 nil dispatch。

- [ ] **步骤 5：为 delete DTO 写红灯测试**

在删除成功测试中断言：

```go
body := ai.lastRequest(t).Body.(map[string]any)
want := map[string]any{
    "document_id": strconv.FormatInt(doc.ID, 10),
    "kb_id": strconv.FormatInt(kb.ID, 10),
    "operation_id": strconv.FormatInt(op.ID, 10),
    "fencing_token": int64(1),
    "delete_all_versions": true,
}
```

运行：

```bash
go test ./internal/service -run TestKBAsyncOperationConsumerDeletesDocumentInExternalOrder -v
```

预期：`FAIL`，缺少 operation/fence/delete mode。

- [ ] **步骤 6：实现命名 delete DTO**

在 consumer 文件定义：

```go
type embeddingDeleteRequest struct {
    DocumentID       string `json:"document_id"`
    KBID             string `json:"kb_id"`
    OperationID      string `json:"operation_id"`
    FencingToken     int64  `json:"fencing_token"`
    ContentVersion   *int64 `json:"content_version,omitempty"`
    DeleteAllVersions bool  `json:"delete_all_versions"`
}
```

`executeDelete` 接收 `op *model.AsyncOperation`，发送 `DeleteAllVersions: true`。保持 FastAPI→MinIO→MySQL 顺序。

- [ ] **步骤 7：为 GC consumer 写红灯测试**

新增 helper 创建 GC operation，随后新增：

```go
func TestKBAsyncOperationConsumerGCDeletesOnlyInactiveVersion(t *testing.T) {
    // doc.ActiveVersion=2，GC payload target=1。
    // ProcessNext 后断言 FastAPI body content_version=1、delete_all_versions=false、
    // operation_id/fencing_token 正确，MinIO 与 MySQL document 均未删除，GC SUCCEEDED。
}

func TestKBAsyncOperationConsumerGCCancelsCurrentActiveVersion(t *testing.T) {
    // doc.ActiveVersion=1，GC target=1。
    // 断言 FastAPI 未调用，operation 终态为 CANCELLED，last_error 说明 target active。
}
```

- [ ] **步骤 8：运行 GC 红灯**

```bash
go test ./internal/service -run 'TestKBAsyncOperationConsumerGC' -v
```

预期：consumer 不领取 `KB_DOCUMENT_INDEX_GC` 或测试编译失败。

- [ ] **步骤 9：实现 GC payload、领取和安全终止**

添加：

```go
type kbIndexGCOperationPayload struct {
    DocumentID     string `json:"document_id"`
    KBID           string `json:"kb_id"`
    ContentVersion int64  `json:"content_version"`
}
```

将 `model.KBOperationDocumentIndexGC` 加入 `kbOperationTypes` 和 `execute` switch。解析时校验 aggregate/document/KB/version。

在调用 FastAPI 前：

```go
allowed, err := c.service.repo.CanDeleteDocumentIndexVersion(ctx, op.AggregateID, kbID, payload.ContentVersion)
```

若 `allowed == false`，返回专用 sentinel：

```go
var errGCVersionActive = errors.New("GC target is current active version")
```

`process` 捕获该 sentinel 后用 captured owner/fence：

```go
c.repo.Finish(ctx, op.ID, c.owner, op.FenceToken, model.AsyncOperationStatusCancelled, "", err.Error())
```

允许时发送 `ContentVersion: &payload.ContentVersion`、`DeleteAllVersions: false`，不调用 MinIO、不删除 MySQL document。FastAPI/瞬态 DB 错误按 delete 同类安全重试，`MaxAttempts=3`。

- [ ] **步骤 10：运行 build/delete/GC/ownership 测试**

```bash
go test ./internal/service -run 'TestKBAsyncOperationConsumer(BuildsDocument|DeletesDocument|GC|DoesNotFinishAfterHeartbeat|WaitsForRunningBuild)' -v
```

预期：`PASS`。

- [ ] **步骤 11：将 legacy `KB_BUILD` lifecycle task 一律转换为标准 build intent**

先在 `internal/repository/repository_test.go` 添加：

```go
func TestKBRepositoryCreatesStableBuildIntentForExistingDocument(t *testing.T) {
    // 创建 desired_version=2、非 DELETING 的已有文档。
    first, err := repo.CreateBuildIntentForExistingDocument(context.Background(), doc.ID, doc.KbID, 2)
    if err != nil { t.Fatal(err) }
    second, err := repo.CreateBuildIntentForExistingDocument(context.Background(), doc.ID, doc.KbID, 2)
    if err != nil { t.Fatal(err) }
    if first.ID != second.ID || first.IdempotencyKey != fmt.Sprintf("kb-document-build:%d:v2", doc.ID) {
        t.Fatalf("build intents first=%+v second=%+v", first, second)
    }
}
```

运行：

```bash
go test ./internal/repository -run TestKBRepositoryCreatesStableBuildIntentForExistingDocument -v
```

预期：编译失败，repository API 不存在。

新增接口和实现：

```go
CreateBuildIntentForExistingDocument(ctx context.Context, documentID, kbID, version int64) (*model.AsyncOperation, error)
```

该 API 在同一 transaction 中 `FOR UPDATE` 锁定 document，验证 `kb_id`、`desired_version`、`status <> DELETING`，调用已有 `buildDocumentOperation` 和 `CreateOrGetAsyncOperation` 创建或复用稳定 intent。

再在 `internal/service/kb_test.go` 添加：

```go
func TestKBServiceLegacyBuildTaskCreatesOperationWithoutDispatchingFastAPI(t *testing.T) {
    // 创建 legacy KB_BUILD lifecycle task 和已有文档。
    // 调用 processKBBuildTask，断言 lifecycle task SUCCESS、
    // 产生 KB_DOCUMENT_BUILD operation，fakeAI 调用数为 0。
}
```

将 `processKBBuildTask` 固定改为：claim lifecycle task → 查询文档 → 调用 `CreateBuildIntentForExistingDocument(ctx, task.DocumentID, task.KbID, doc.DesiredVersion)` → lifecycle task 标记 `SUCCESS`。它不得调用 `buildEmbedding`、`executeEmbeddingBuild`、FastAPI 或 MinIO。

运行：

```bash
go test ./internal/repository -run TestKBRepositoryCreatesStableBuildIntentForExistingDocument -v
go test ./internal/service -run TestKBServiceLegacyBuildTaskCreatesOperationWithoutDispatchingFastAPI -v
```

预期：`PASS`。

- [ ] **步骤 12：检查点**

展示内部 DTO、GC consumer、legacy dispatch 边界和测试结果；不 commit。

---

## 任务 6：把 KB 级删除收敛到受 fence 保护的文档 delete operation

**文件：**
- 修改：`ai-workspace-backend/internal/service/kb.go`
- 修改：`ai-workspace-backend/internal/service/kb_test.go`
- 复用：`ai-workspace-backend/internal/repository/kb.go` 的 `BeginDocumentDeleteWithCleanupIntent`

- [ ] **步骤 1：编写 KB lifecycle 不直调外部删除的红灯测试**

在 `internal/service/kb_test.go` 添加：

```go
func TestKBServiceDeleteLifecycleCreatesDocumentIntentsBeforeCascade(t *testing.T) {
    // 创建 DELETING KB、两个 document 和已领取的 KB_DELETE lifecycle task。
    err := svc.processKBDeleteTask(task)
    if err == nil {
        t.Fatal("first pass must wait for document delete operations")
    }
    if ai.callCount() != 0 || store.deleteCount() != 0 {
        t.Fatalf("KB lifecycle must not call external delete: ai=%d minio=%d", ai.callCount(), store.deleteCount())
    }
    // 断言两个文档均为 DELETING，且各只有一个 KB_DOCUMENT_DELETE operation。
    // 断言 KB 和文档尚未被 cascade 删除。
}

func TestKBServiceDeleteLifecycleFinishesAfterDocumentOperationsRemoveAllDocuments(t *testing.T) {
    // 创建 DELETING KB 和不含 document 的已领取 KB_DELETE lifecycle task。
    if err := svc.processKBDeleteTask(task); err != nil { t.Fatal(err) }
    // 断言 KB 被 cascade 删除且 lifecycle task SUCCESS；外部客户端仍无调用。
}
```

- [ ] **步骤 2：运行红灯**

```bash
go test ./internal/service -run 'TestKBServiceDeleteLifecycle' -v
```

预期：第一个测试因现有代码直接调用 MinIO/FastAPI 失败。

- [ ] **步骤 3：实现唯一的 KB lifecycle 编排路径与耗尽 operation 恢复**

先扩展 `AsyncOperationRepository`：

```go
RequeueExhaustedByType(
    ctx context.Context,
    id int64,
    operationType string,
    nextRunAt time.Time,
    additionalAttempts int,
) (bool, error)
```

实现只允许：

```sql
id = ? AND operation_type = ? AND status = 'FAILED' AND attempts >= max_attempts
```

更新：

```go
map[string]any{
    "status":       model.AsyncOperationStatusPending,
    "max_attempts": gorm.Expr("max_attempts + ?", additionalAttempts),
    "next_run_at": nextRunAt,
    "last_error":  "",
    "finished_at": nil,
}
```

`additionalAttempts` 必须为正数；调用不存在/未耗尽/类型不匹配时返回 `false`。在 `internal/repository/async_operation_test.go` 添加 `TestAsyncOperationRepositoryRequeuesOnlyExhaustedDeleteOperation`，先运行确认编译红灯，再实现并运行：

```bash
go test ./internal/repository -run TestAsyncOperationRepositoryRequeuesOnlyExhaustedDeleteOperation -v
```

`KBService` 新增：

```go
operationRepo repository.AsyncOperationRepository
```

`NewKBService` 使用同一 `db` 初始化 `repository.NewAsyncOperationRepository(db)`；测试构造也注入对应 fake/real repository。

`processKBDeleteTask` 固定执行：

```go
docs, err := s.repo.ListDocumentsByKB(task.KbID)
if err != nil {
    _ = s.repo.FinishLifecycleTask(task.ID, owner, model.TaskStatusFailed, err.Error())
    return err
}
if len(docs) > 0 {
    for _, doc := range docs {
        op, err := s.repo.BeginDocumentDeleteWithCleanupIntent(context.Background(), doc.ID)
        if err != nil {
            _ = s.repo.FinishLifecycleTask(task.ID, owner, model.TaskStatusFailed, err.Error())
            return err
        }
        if op.Status == model.AsyncOperationStatusFailed && op.Attempts >= op.MaxAttempts {
            requeued, err := s.operationRepo.RequeueExhaustedByType(
                context.Background(), op.ID, model.KBOperationDocumentDelete,
                time.Now().Add(time.Minute), 3,
            )
            if err != nil {
                _ = s.repo.FinishLifecycleTask(task.ID, owner, model.TaskStatusFailed, err.Error())
                return err
            }
            if !requeued {
                conflict := common.ErrConflict("文档删除操作状态已变化")
                _ = s.repo.FinishLifecycleTask(task.ID, owner, model.TaskStatusFailed, conflict.Error())
                return conflict
            }
        }
    }
    waitErr := fmt.Errorf("waiting for %d document delete operations", len(docs))
    _ = s.repo.FinishLifecycleTask(task.ID, owner, model.TaskStatusFailed, waitErr.Error())
    return waitErr
}
```

现有 `ClaimLifecycleTask` 明确允许 `PENDING/FAILED`，`RetryLifecycleTasks` 会枚举并重领 `FAILED` lifecycle task；因此这里的 `FAILED` 是可重试等待态，不是终态。新增端到端测试：第一次运行创建文档 delete intents 并进入 `FAILED`；执行所有 document consumer 后再次调用 `RetryLifecycleTasks`，断言 KB cascade 完成且 lifecycle task 为 `SUCCESS`。

后续空文档分支：

```go
if err := s.repo.DeleteKBCascade(task.KbID, nil); err != nil {
    _ = s.repo.FinishLifecycleTask(task.ID, owner, model.TaskStatusFailed, err.Error())
    return err
}
return s.repo.FinishLifecycleTask(task.ID, owner, model.TaskStatusSuccess, "")
```

删除 lifecycle 内所有 `store.Delete` 和 `ai.SendMethod("/embedding/delete")` 调用。文档 consumer 继续独占“外部三投影 → MinIO → MySQL document cascade”的顺序与 operation/fence。

- [ ] **步骤 4：运行 KB lifecycle 与 document consumer 测试**

```bash
go test ./internal/service -run 'TestKBServiceDeleteLifecycle|TestKBAsyncOperationConsumerDeletesDocumentInExternalOrder' -v
```

预期：`PASS`。

- [ ] **步骤 5：检查点**

展示 KB lifecycle 只创建 intent、文档 consumer 独占外部删除的证据；不 commit。

---

## 任务 7：Go RAG 注入 MySQL 权威 active map

**文件：**
- 修改：`ai-workspace-backend/internal/service/kb.go`
- 修改：`ai-workspace-backend/internal/handler/rag.go`
- 创建或修改：`ai-workspace-backend/internal/handler/rag_test.go`
- 修改：相关 service 测试文件（若已有 KB service 测试 fixture，放在 `internal/service/kb_test.go`）

- [ ] **步骤 1：为 service 入口写红灯测试**

新增：

```go
func TestKBServiceActiveDocumentVersionsRequiresOwnership(t *testing.T) {
    // userA 创建 KB；userB 调用必须得到既有无权限/不存在语义。
}

func TestKBServiceActiveDocumentVersionsReturnsRepositoryMap(t *testing.T) {
    // 创建 active DONE/PROCESSING/FAILED 文档与 DELETING/zero 文档，
    // 断言 service 返回 repository 已过滤映射。
}
```

- [ ] **步骤 2：运行 service 红灯**

```bash
go test ./internal/service -run TestKBServiceActiveDocumentVersions -v
```

预期：编译失败，方法不存在。

- [ ] **步骤 3：实现 service 方法**

```go
func (s *KBService) ActiveDocumentVersions(ctx context.Context, kbID, userID int64) (map[string]int64, error) {
    if _, err := s.GetOwned(kbID, userID); err != nil {
        return nil, err
    }
    return s.repo.ListActiveDocumentVersions(ctx, kbID)
}
```

- [ ] **步骤 4：为内部 RAG body 写红灯测试**

将 body 纯构造提取为：

```go
func buildRAGFastAPIBody(
    sess *model.RagSession,
    req ragChatRequest,
    history []map[string]string,
    memoryContext any,
    activeVersions map[string]int64,
) map[string]any
```

在 `rag_test.go` 直接测试：

```go
func TestBuildRAGFastAPIBodyIncludesAuthoritativeActiveVersions(t *testing.T) {
    got := buildRAGFastAPIBody(sess, req, history, memory, map[string]int64{"42": 2})
    if !reflect.DeepEqual(got["active_versions"], map[string]int64{"42": 2}) {
        t.Fatalf("active_versions=%v", got["active_versions"])
    }
}
```

浏览器 request struct 不新增 `active_versions` 字段，避免客户端注入覆盖。

- [ ] **步骤 5：运行 handler 红灯**

```bash
go test ./internal/handler -run TestBuildRAGFastAPIBodyIncludesAuthoritativeActiveVersions -v
```

预期：编译失败，helper 不存在。

- [ ] **步骤 6：在 `RAGChat` 中查询并注入 active map**

在 session/KB 归属校验后调用：

```go
activeVersions, err := service.KBSvc.ActiveDocumentVersions(c.Request.Context(), sess.KbID, userID)
if err != nil {
    common.Error(c, err)
    return
}
```

将 map 传给 body helper。不要写入 SSE source、消息持久化或浏览器响应。

- [ ] **步骤 7：运行 service/handler 测试**

```bash
go test ./internal/service -run TestKBServiceActiveDocumentVersions -v
go test ./internal/handler -run 'TestBuildRAGFastAPIBody|RAG' -v
```

预期：`PASS`。

- [ ] **步骤 8：检查点**

展示浏览器请求结构未变化、内部 body 新字段和 SSE 回归结果；不 commit。

---

## 任务 8：FastAPI DTO 强制版本契约

**文件：**
- 创建：`ai-service/tests/test_kb_version_fencing.py`
- 修改：`ai-service/app/models/embedding.py`
- 修改：`ai-service/app/models/rag.py`
- 修改：构造这些 DTO 的现有 Python 测试

- [ ] **步骤 1：写 DTO 红灯测试**

`tests/test_kb_version_fencing.py`：

```python
import unittest
from pydantic import ValidationError
from app.models.embedding import EmbeddingBuildRequest, EmbeddingDeleteRequest
from app.models.rag import RagChatRequest


class KBVersionFencingModelTests(unittest.TestCase):
    def test_build_requires_operation_version_and_fence(self):
        with self.assertRaises(ValidationError):
            EmbeddingBuildRequest(kb_id="7", document_id="42", file_path="kb/x", file_name="x.txt")

    def test_build_rejects_non_positive_version_and_fence(self):
        with self.assertRaises(ValidationError):
            EmbeddingBuildRequest(
                kb_id="7", document_id="42", file_path="kb/x", file_name="x.txt",
                operation_id="123", content_version=0, fencing_token=0,
            )

    def test_version_delete_requires_content_version(self):
        with self.assertRaises(ValidationError):
            EmbeddingDeleteRequest(
                kb_id="7", document_id="42", operation_id="123",
                fencing_token=1, delete_all_versions=False,
            )

    def test_document_delete_requires_operation_and_fence(self):
        with self.assertRaises(ValidationError):
            EmbeddingDeleteRequest(kb_id="7", document_id="42", delete_all_versions=True)

    def test_rag_requires_active_versions(self):
        with self.assertRaises(ValidationError):
            RagChatRequest(session_id="1", kb_id="7", question="q")
```

- [ ] **步骤 2：运行红灯**

```bash
cd ai-service
uv run python -m unittest tests.test_kb_version_fencing.KBVersionFencingModelTests -v
```

预期：至少 build/rag 缺字段测试失败，因为现有 DTO 接受请求。

- [ ] **步骤 3：实现 DTO 与明确 delete validator**

```python
from pydantic import BaseModel, Field, model_validator

class EmbeddingBuildRequest(BaseModel):
    kb_id: str
    document_id: str
    file_path: str
    file_name: str
    operation_id: str = Field(min_length=1)
    content_version: int = Field(gt=0)
    fencing_token: int = Field(gt=0)
    chunk_size: int = 500
    chunk_overlap: int = 50

class EmbeddingDeleteRequest(BaseModel):
    kb_id: str
    document_id: str | None = None
    operation_id: str | None = None
    fencing_token: int | None = Field(default=None, gt=0)
    content_version: int | None = Field(default=None, gt=0)
    delete_all_versions: bool = True

    @model_validator(mode="after")
    def validate_delete_scope(self):
        if self.document_id is None:
            if self.operation_id is not None or self.fencing_token is not None or self.content_version is not None:
                raise ValueError("KB delete must not include document operation fields")
            if not self.delete_all_versions:
                raise ValueError("KB delete must delete all versions")
            return self
        if not self.operation_id or self.fencing_token is None:
            raise ValueError("document delete requires operation_id and fencing_token")
        if self.delete_all_versions and self.content_version is not None:
            raise ValueError("all-version delete must not include content_version")
        if not self.delete_all_versions and self.content_version is None:
            raise ValueError("version delete requires content_version")
        return self
```

`RagChatRequest` 新增：

```python
active_versions: dict[str, int]
```

并用 field validator 拒绝非正版本；空 map 合法，语义为不召回任何 KB 文档。

- [ ] **步骤 4：适配现有 Python 测试 fixture**

所有 `EmbeddingBuildRequest(...)` 补：

```python
operation_id="123", content_version=1, fencing_token=1
```

所有直接 `RagChatRequest(...)` 补：

```python
active_versions={"42": 1}
```

这一步只适配 fixture，不改变生产行为。

- [ ] **步骤 5：运行 DTO 与相关模型测试**

```bash
uv run python -m unittest tests.test_kb_version_fencing tests.test_embedding_config tests.test_hybrid_search -v
```

预期：DTO 测试通过；版本化 build/retrieval 行为测试尚未添加。

- [ ] **步骤 6：检查点**

展示内部 DTO 和明确隔离的 KB collection cleanup 分支；不 commit。

---

## 任务 9：版本化 build，停止预删 active 数据

**文件：**
- 修改：`ai-service/app/embedding/service.py`
- 修改：`ai-service/tests/test_enterprise_rag.py`
- 修改：`ai-service/tests/test_embedding_config.py`
- 修改：`ai-service/tests/test_kb_version_fencing.py`

- [ ] **步骤 1：为版本化 chunk 写红灯测试**

更新切片测试调用签名并断言：

```python
chunks = _split_segments("42", 2, "report.pdf", segments, 500, 50)
self.assertEqual(chunks[0].chunk_id, "42:2:0")
```

新增 async 测试，patch Chroma/Meili/Graph 写入并捕获 metadata：

```python
async def test_build_writes_version_fencing_metadata_without_predelete(self):
    req = EmbeddingBuildRequest(
        kb_id="7", document_id="42", file_path="kb/x", file_name="x.txt",
        operation_id="123", content_version=2, fencing_token=4,
    )
    # patch loader、embedding、collection.upsert、meili upsert、graph store。
    # 将 delete_by_document patch 为一调用就失败的断言。
    await build_embedding(req)
    self.assertEqual(chroma_meta["content_version"], 2)
    self.assertEqual(chroma_meta["operation_id"], "123")
    self.assertEqual(chroma_meta["fencing_token"], 4)
```

- [ ] **步骤 2：运行红灯**

```bash
uv run python -m unittest tests.test_enterprise_rag tests.test_kb_version_fencing -v
```

预期：chunk ID 仍为旧格式，或 build 调用了预删函数。

- [ ] **步骤 3：修改 `_split_segments` 与 build 调用**

签名：

```python
def _split_segments(document_id: str, content_version: int, file_name: str, segments, chunk_size: int, chunk_overlap: int):
```

ID：

```python
chunk_id=f"{document_id}:{content_version}:{chunk_index}"
```

`build_embedding` 传 `req.content_version`。

- [ ] **步骤 4：移除 build 开头的文档级预删**

删除：

```python
delete_vectors_by_document(req.kb_id, req.document_id)
await delete_keyword_by_document(req.kb_id, req.document_id)
```

不要移动到 build 尾部；旧 active 版本由 GC operation 清理。

- [ ] **步骤 4a：在同版本重新执行前精确收敛 inactive target version**

先在 Go repository 的 `StartEmbeddingBuildOperation` 测试中新增：

```go
func TestKBRepositoryStartBuildRejectsAlreadyActiveTargetVersion(t *testing.T) {
    // 文档 DesiredVersion=2、ActiveVersion=2；operation payload target_version=2。
    // 调用 StartEmbeddingBuildOperation，断言 conflict，document/task/operation 不变。
}
```

将 `StartEmbeddingBuildOperation` 的 document 条件固定为 `active_version <> target_version`；这证明 FastAPI 收到的 target version 当前不可见，因此可安全精确清理同版本残留。

再在 `tests/test_kb_version_fencing.py` 添加：

```python
async def test_retry_cleans_only_inactive_target_version_before_writing(self):
    # 第一次 v2 部分写入残留更多 chunk；第二次 v2 build 切片更少。
    # 断言 build 写入前依次调用 Chroma/Meili/Neo4j 的 version=2 删除，
    # 从未调用 document/all-version delete，v1 fake 数据保持不变。
```

`build_embedding` 在完成配置验证、下载与切片后，在首批 Chroma upsert 前调用：

```python
delete_vectors_by_document_version(req.kb_id, req.document_id, req.content_version)
await delete_keyword_by_document_version(req.kb_id, req.document_id, req.content_version)
graph_store.delete_document_versions(
    kb_id=req.kb_id,
    document_id=req.document_id,
    content_version=req.content_version,
)
```

Chroma、MeiliSearch、Neo4j 的同版本精确清理任一失败都使 build 失败：可选投影的普通新写入仍可降级，但无法确认旧 target-version 残留已清除时继续 publish 会在依赖恢复后泄露同版本旧 chunk。不得调用任何按 document 或 all-version 的删除 API。

运行：

```bash
cd ai-workspace-backend
go test ./internal/repository -run TestKBRepositoryStartBuildRejectsAlreadyActiveTargetVersion -v
cd ../ai-service
uv run python -m unittest tests.test_kb_version_fencing.KBVersionFencingModelTests.test_retry_cleans_only_inactive_target_version_before_writing -v
```

预期：`PASS`。

- [ ] **步骤 5：为三投影构造统一 fencing metadata**

定义局部基础字典：

```python
fencing_meta = {
    "kb_id": req.kb_id,
    "document_id": req.document_id,
    "content_version": req.content_version,
    "operation_id": req.operation_id,
    "fencing_token": req.fencing_token,
}
```

Chroma metadata 和 `MeiliChunk` 都复制该信息。调用 `upsert_document_graph` 时以命名参数传入 version/operation/fence。保留现有 citation/OCR/entity/relation 字段。

- [ ] **步骤 6：添加 partial build 回归测试**

```python
async def test_partial_v2_build_never_deletes_v1(self):
    # collection.upsert 第一批成功、第二批抛错；
    # 断言 build 抛错，document delete helper 从未调用，v1 fake 数据未被修改。
```

- [ ] **步骤 7：运行 embedding 测试**

```bash
uv run python -m unittest tests.test_embedding_config tests.test_enterprise_rag tests.test_kb_version_fencing -v
```

预期：`PASS`。

- [ ] **步骤 8：检查点**

展示 storage ID、metadata 和“不预删”红绿证据；不 commit。

---

## 任务 10：实现 Chroma 精确删除与 active/legacy 查询

**文件：**
- 创建：`ai-service/tests/test_chroma_client.py`
- 修改：`ai-service/app/vectorstore/chroma_client.py`
- 修改：`ai-service/app/rag/graph.py`（仅接入 client helper，完整召回测试留任务 12）

- [ ] **步骤 1：写“不创建式删除”红灯测试**

fake client 分别记录 `get_collection` 和 `get_or_create_collection`：

```python
from chromadb.errors import NotFoundError


class ChromaClientTests(unittest.TestCase):
    def test_delete_missing_collection_does_not_create_collection(self):
        client.get_collection.side_effect = NotFoundError("collection not found")
        delete_by_document("7", "42")
        client.get_or_create_collection.assert_not_called()

    def test_delete_propagates_connection_error(self):
        client.get_collection.side_effect = RuntimeError("chroma unavailable")
        with self.assertRaisesRegex(RuntimeError, "unavailable"):
            delete_by_document("7", "42")
```

当前锁定依赖为 `chromadb==1.5.9`；生产实现和测试统一使用 `from chromadb.errors import NotFoundError`，禁止按异常 message 判断。

- [ ] **步骤 2：运行红灯**

```bash
uv run python -m unittest tests.test_chroma_client -v
```

预期：删除调用了 `get_or_create_collection` 或真实错误被错误处理。

- [ ] **步骤 3：实现 `get_collection_if_exists`**

```python
def get_collection_if_exists(kb_id: str):
    try:
        return get_chroma_client().get_collection(_collection_name(kb_id))
    except NotFoundError:
        return None
```

`delete_by_document` 遇到 `None` 直接成功，其他异常继续抛出。`delete_collection` 也只忽略明确 NotFound。

- [ ] **步骤 4：写版本删除红灯测试**

```python
def test_delete_version_two_keeps_version_one(self):
    collection.get.return_value = {
        "ids": ["42:1:0", "42:2:0"],
        "metadatas": [
            {"document_id": "42", "content_version": 1},
            {"document_id": "42", "content_version": 2},
        ],
    }
    delete_by_document_version("7", "42", 2)
    collection.delete.assert_called_once_with(ids=["42:2:0"])

def test_delete_version_one_includes_legacy(self):
    # ids 包含 42_0（无 content_version）、42:1:0、42:2:0；
    # 断言只删除前两者。
```

- [ ] **步骤 5：实现枚举后精确 ID 删除**

```python
def delete_by_document_version(kb_id: str, document_id: str, content_version: int) -> None:
    collection = get_collection_if_exists(kb_id)
    if collection is None:
        return
    found = collection.get(where={"document_id": document_id}, include=["metadatas"])
    ids = []
    for chunk_id, metadata in zip(found.get("ids", []), found.get("metadatas", []), strict=True):
        stored = metadata.get("content_version")
        if stored == content_version or (content_version == 1 and stored is None):
            ids.append(chunk_id)
    if ids:
        collection.delete(ids=ids)
```

- [ ] **步骤 6：写 active query 红灯测试**

定义目标 API：

```python
def query_active_versions(kb_id, query_embedding, active_versions, top_k, batch_size=64) -> list[SourceDocument]
```

```python
def _active_where(batch: list[tuple[str, int]]) -> dict:
    pairs = [
        {"$and": [
            {"document_id": {"$eq": document_id}},
            {"content_version": {"$eq": version}},
        ]}
        for document_id, version in batch
    ]
    return pairs[0] if len(pairs) == 1 else {"$or": pairs}
```

两个及以上 pair 才使用 `$or`。测试必须覆盖：单文档 map；`batch_size=2` 且 3 个文档时最后一批 singleton；空 map 不查询；active v1 legacy 文档先 `get` 计算完整候选数，再按文档 query，过滤缺失版本或 version 1；不得执行全库固定 `top_k` 后过滤。

- [ ] **步骤 7：实现 strict 分批与 legacy v1 兼容**

严格版本的每批查询只通过 `_active_where(batch)` 构造 `where`；禁止在调用处再次手写 `$or`。两个及以上 pair 得到 `$or`，singleton 得到单个 `$and`。

legacy active v1 因 Chroma 缺失字段过滤能力有限，按文档：

1. `collection.get(where={"document_id": docID}, include=["metadatas"])`；
2. 用返回条数作为该文档 query 的 `n_results` 上限；
3. 接纳 metadata `content_version in (None, 1)`；
4. 与 strict 结果按距离排序并截取 `top_k`。

该兼容分支仅服务 active version 1，不允许 v2+ staged 数据进入候选。

- [ ] **步骤 8：运行 Chroma 测试**

```bash
uv run python -m unittest tests.test_chroma_client -v
```

预期：`PASS`。

- [ ] **步骤 9：检查点**

展示 NotFound/真实错误区分、版本删除和 legacy 查询策略；不 commit。

---

## 任务 11：MeiliSearch 版本过滤与异步 task 终态

**文件：**
- 修改：`ai-service/app/config/settings.py`
- 修改：`ai-service/.env.example`
- 修改：`ai-service/app/vectorstore/meili_client.py`
- 修改：`ai-service/tests/test_meili_client.py`

- [ ] **步骤 1：写 schema/文档字段红灯测试**

新增断言：

```python
async def test_filterable_attributes_include_content_version(self):
    await _ensure_index(client)
    self.assertIn("content_version", filterable_request.json)

async def test_upsert_contains_version_operation_and_fence(self):
    chunk = MeiliChunk(
        id="42:2:0", kb_id="7", document_id="42", chunk_id="42:2:0",
        chunk_index=0, file_name="x.txt", content="content",
        content_version=2, operation_id="123", fencing_token=4,
    )
    await upsert_chunks([chunk])
    document = add_documents_request.json[0]
    self.assertEqual(document["content_version"], 2)
```

- [ ] **步骤 2：运行红灯**

```bash
uv run python -m unittest tests.test_meili_client -v
```

预期：dataclass 不接受字段或 filterable attributes 缺版本。

- [ ] **步骤 3：扩展 `MeiliChunk` 和 index settings**

```python
content_version: int
operation_id: str
fencing_token: int
```

filterable attributes：

```python
["kb_id", "document_id", "content_version"]
```

- [ ] **步骤 4：写 timeout 配置与 task 终态红灯测试**

先新增同步配置断言：

```python
def test_meilisearch_timeout_defaults_to_ten_seconds(self):
    self.assertEqual(settings.meilisearch_timeout, 10.0)
```

再用 fake HTTP 响应序列：初始写返回 `{"taskUid": 9}`，随后 `/tasks/9` 依次返回 `enqueued`、`processing`、`succeeded`。断言函数在终态前不返回。另写 failed task 测试，断言抛出包含 Meili error 的异常。

- [ ] **步骤 5：实现 timeout 配置与 task 等待 helper**

在 `app/config/settings.py` 紧随 Meili 配置添加：

```python
meilisearch_timeout: float = 10.0
```

在 `.env.example` 的 MeiliSearch 段添加：

```dotenv
MEILISEARCH_TIMEOUT=10
```

`httpx.AsyncClient` 与 deadline 均使用该字段：

```python
async def _wait_for_task(client: httpx.AsyncClient, task_uid: int) -> None:
    deadline = asyncio.get_running_loop().time() + settings.meilisearch_timeout
    while True:
        response = await client.get(_base_url(f"/tasks/{task_uid}"))
        response.raise_for_status()
        task = response.json()
        if task["status"] == "succeeded":
            return
        if task["status"] == "failed":
            raise RuntimeError(f"MeiliSearch task failed: {task.get('error')}")
        if asyncio.get_running_loop().time() >= deadline:
            raise TimeoutError(f"MeiliSearch task {task_uid} timed out")
        await asyncio.sleep(0.05)
```

把 create-index、settings、upsert、delete 的响应统一提取 `taskUid` 并等待成功。测试 patch `asyncio.sleep`，不真实等待。调用侧错误矩阵固定为：

| Meili 操作 | 失败语义 |
|---|---|
| 同版本精确 delete | build 失败，禁止 publish |
| 普通 create-index/settings/upsert | embedding service 捕获、记录诊断并继续 Chroma 主 build |
| 文档 all-version delete / GC delete | delete API 失败，Go operation 重试 |
| RAG search | 返回空关键词支路，保留向量候选 |

在 `tests/test_kb_version_fencing.py` 添加 `test_meili_upsert_task_failure_does_not_fail_primary_build`；在 `tests/test_meili_client.py` 保留 task failed 抛错测试。前者先确认红灯，再由 embedding service 只捕获普通写入异常并记录诊断；不得捕获同版本精确 delete 或文档 delete 的异常。

- [ ] **步骤 6：写版本 delete/search 红灯测试**

先增加 delete missing-index 语义：

```python
async def test_delete_version_missing_index_is_idempotent_success(self):
    # GET index 返回 404；断言 delete helper 正常返回且不提交 delete task。

async def test_delete_version_propagates_non_not_found_error(self):
    # GET index 返回 401/500；断言原错误向上抛出。
```

`delete_by_document_version` 先 GET index：仅明确 HTTP 404 归一为“目标不存在即成功”；连接、鉴权、其他 4xx/5xx 与 task failed 均向上抛出。这样首次 build 在 Meili index 尚未创建时不会被 inactive-target cleanup 阻断。

再写版本 search 测试。目标 API：

```python
async def delete_by_document_version(kb_id: str, document_id: str, content_version: int) -> None
async def search_chunks(kb_id: str, query: str, top_k: int, active_versions: dict[str, int], batch_size: int = 64) -> list[SourceDocument]
```

version 1 filter 必须包含：

```text
(content_version = 1 OR content_version NOT EXISTS)
```

并与 active v1 document ID 组合。v2+ 使用严格 pair。测试还要断言空 map 不发 search 请求。

- [ ] **步骤 7：实现安全 filter 构造与分批搜索**

复用 `_filter_eq` 转义，不拼接未经转义的 document ID。每批查询仅包含 active pair；合并结果按 Meili score 排序/去重后截取 `top_k`。所有返回候选再做客户端防御性校验：document 必须存在于 map，版本缺失只等价于 1。

- [ ] **步骤 8：运行 Meili 测试**

```bash
uv run python -m unittest tests.test_meili_client -v
```

预期：`PASS`。

- [ ] **步骤 9：检查点**

展示 task 终态、版本过滤和 legacy filter 测试；不 commit。

---

## 任务 12：Neo4j 版本化投影、删除与 active 查询

**文件：**
- 修改：`ai-service/app/graphstore/neo4j_store.py`
- 修改：`ai-service/tests/test_enterprise_rag.py`

- [ ] **步骤 1：写图 upsert 红灯测试**

用 fake session 捕获 Cypher 参数：

```python
def test_graph_upsert_uses_versioned_chunk_identity_without_document_predelete(self):
    store.upsert_document_graph(
        kb_id="7", document_id="42", file_name="x.txt",
        content_version=2, operation_id="123", fencing_token=4,
        entities=entities, relations=relations,
    )
    self.assertFalse(any(call.target == store._delete_document for call in writes))
    self.assertTrue(all(call.kwargs["content_version"] == 2 for call in writes))
```

- [ ] **步骤 2：运行红灯**

```bash
uv run python -m unittest tests.test_enterprise_rag -v
```

预期：签名不接受 version/fence 或仍执行 document predelete。

- [ ] **步骤 3：版本化 Cypher identity 和属性**

`upsert_document_graph` 接受 `content_version/operation_id/fencing_token`，不调用 `_delete_document`。`KBChunk` MERGE identity 至少包含：

```cypher
{kb_id: $kb_id, document_id: $document_id,
 content_version: $content_version, chunk_id: $chunk_id}
```

chunk 设置 `operation_id/fencing_token`；relation 节点或关系也带 `content_version`，避免跨版本合并引用。

- [ ] **步骤 4：写版本删除和搜索红灯测试**

目标 API：

```python
def delete_document_versions(self, *, kb_id: str, document_id: str, content_version: int | None) -> None
def search(self, kb_id: str, query: str, active_versions: dict[str, int], top_k: int = 5) -> list[SourceDocument]
```

测试：`None` 删除全部；`2` 只删 version 2；`1` 同时匹配 `coalesce(c.content_version, 1) = 1`；search Cypher 必须使用 active map，异常返回 `[]`。

- [ ] **步骤 5：实现 delete/search**

搜索固定使用 active-version 列表，不使用动态 map access：

```python
active_pairs = [
    {"document_id": document_id, "content_version": content_version}
    for document_id, content_version in active_versions.items()
]
```

Cypher 固定为：

```cypher
UNWIND $active_pairs AS active
MATCH (c:KBChunk {
  kb_id: $kb_id,
  document_id: active.document_id
})
WHERE coalesce(c.content_version, 1) = active.content_version
```

随后接现有 entity/relation 匹配、评分、排序和 limit。空列表在进入 driver 前直接返回 `[]`；任何 Cypher 执行错误返回 `[]`，不得改用无 active-version 条件的查询。

- [ ] **步骤 6：运行图测试**

```bash
uv run python -m unittest tests.test_enterprise_rag -v
```

预期：`PASS`；Neo4j 不可用/过滤失败时为空候选。

- [ ] **步骤 7：检查点**

展示图投影不再覆盖旧版本及 fail-open 不泄露旧候选；不 commit。

---

## 任务 13：Embedding delete 统一执行全版本或指定版本清理

**文件：**
- 修改：`ai-service/app/embedding/router.py`
- 修改：`ai-service/app/vectorstore/chroma_client.py`
- 修改：`ai-service/app/vectorstore/meili_client.py`
- 修改：`ai-service/app/graphstore/neo4j_store.py`
- 修改：`ai-service/tests/test_kb_version_fencing.py`

- [ ] **步骤 1：写 router 分支红灯测试**

新增 async 测试：

```python
async def test_document_delete_cleans_all_versions_in_required_stores(self):
    req = EmbeddingDeleteRequest(
        kb_id="7", document_id="42", operation_id="456",
        fencing_token=2, delete_all_versions=True,
    )
    await delete_embedding(req)
    chroma_delete_all.assert_called_once_with("7", "42")
    meili_delete_all.assert_awaited_once_with("7", "42")
    graph_delete.assert_called_once_with(kb_id="7", document_id="42", content_version=None)

async def test_gc_deletes_only_requested_version(self):
    req = EmbeddingDeleteRequest(
        kb_id="7", document_id="42", operation_id="789", fencing_token=1,
        content_version=1, delete_all_versions=False,
    )
    # 断言三投影收到 version=1，不调用全版本删除。
```

- [ ] **步骤 2：运行红灯**

```bash
uv run python -m unittest tests.test_kb_version_fencing -v
```

预期：router 仍只有旧文档级分支。

- [ ] **步骤 3：实现清晰分支**

路由遵循：

```python
if req.document_id is None:
    delete_collection(req.kb_id)
    await delete_keyword_by_kb(req.kb_id)
elif req.delete_all_versions:
    delete_vectors_by_document(req.kb_id, req.document_id)
    await delete_keyword_by_document(req.kb_id, req.document_id)
    get_graph_store().delete_document_versions(
        kb_id=req.kb_id,
        document_id=req.document_id,
        content_version=None,
    )
else:
    delete_vectors_by_document_version(req.kb_id, req.document_id, req.content_version)
    await delete_keyword_by_document_version(req.kb_id, req.document_id, req.content_version)
    get_graph_store().delete_document_versions(
        kb_id=req.kb_id,
        document_id=req.document_id,
        content_version=req.content_version,
    )
```

Chroma 和 Meili 是必需清理目标，错误向上返回。Neo4j 保持 adapter 内 best-effort 日志语义。

- [ ] **步骤 4：写错误传播测试**

Chroma 抛连接错误时 router 必须失败；不能返回 `Result.ok()`。Meili task failed 同样失败。明确 NotFound 已在 client 层归一为幂等成功。

- [ ] **步骤 5：运行 delete/client 测试**

```bash
uv run python -m unittest tests.test_kb_version_fencing tests.test_chroma_client tests.test_meili_client -v
```

预期：`PASS`。

- [ ] **步骤 6：检查点**

展示 all-version/version 两种请求的调用矩阵；不 commit。

---

## 任务 14：RAG 三支路只召回 active version

**文件：**
- 修改：`ai-service/app/rag/graph.py`
- 修改：`ai-service/tests/test_hybrid_search.py`
- 修改：`ai-service/tests/test_enterprise_rag.py`
- 修改：`ai-service/tests/test_kb_version_fencing.py`

- [ ] **步骤 1：写 active-only 召回红灯测试**

在 `test_hybrid_search.py` 用 fake helpers 返回同文档 v1/v2：

```python
async def test_recall_passes_active_versions_to_vector_and_keyword_stores(self):
    state = {
        "kb_id": "7", "question": "q", "top_k": 4,
        "active_versions": {"42": 2, "43": 1},
    }
    await _recall_node(state)
    vector.assert_awaited_once_with("7", "q", recall_k, state["active_versions"])
    keyword.assert_awaited_once_with("7", "q", recall_k, state["active_versions"])

async def test_empty_active_versions_returns_no_kb_candidates(self):
    # 断言 Chroma/Meili/Neo4j 都未调用，结果为空。
```

再写 active v1 legacy、active v2、active switch、Meili failure 向量降级场景。

- [ ] **步骤 2：运行红灯**

```bash
uv run python -m unittest tests.test_hybrid_search -v
```

预期：召回函数签名不接受 active map。

- [ ] **步骤 3：扩展 retrieval state 和三支路签名**

```python
class RetrievalState(TypedDict, total=False):
    active_versions: dict[str, int]
```

`retrieve(req)` 注入 `req.active_versions`。向量调用 `query_active_versions(kb_id, query_embedding, active_versions, top_k)`；关键词调用 `search_chunks(kb_id, question, top_k, active_versions)`；图调用 `store.search(kb_id, question, active_versions, top_k)`。

任何支路都不得在 filter 失败时退回无版本查询：

- Chroma 失败：主检索失败；
- Meili 失败：空关键词候选；
- Neo4j 失败：空图候选。

- [ ] **步骤 4：确认 RRF 使用版本化 chunk ID**

更新现有 RRF fixture 为：

```python
"42:2:0"
```

断言相同版本化 `chunk_id` 才融合；不同版本不得误合并。

- [ ] **步骤 5：写 SSE 契约回归测试**

```python
async def test_active_versions_do_not_appear_in_sources_frame(self):
    # 执行 RAG stream，解析首个 sources 帧；
    # 断言帧内无 active_versions/content_version/fencing_token/operation_id，
    # sources 仍先于首个 token。
```

不在 `SourceDocument` 墘加公开 `content_version` 字段；版本信息只用于检索过滤。

- [ ] **步骤 6：运行 RAG 测试**

```bash
uv run python -m unittest tests.test_hybrid_search tests.test_enterprise_rag tests.test_kb_version_fencing -v
```

预期：`PASS`。

- [ ] **步骤 7：检查点**

展示 Chroma/Meili/Neo4j active-only 证据和 SSE 无变化测试；不 commit。

---

## 任务 15：跨服务回归、故障场景与部署兼容检查

**文件：**
- 修改：前述测试文件（只补被本任务发现的缺口）
- 不修改：Web/OpenAPI/SSE schema

- [ ] **步骤 1：运行 Go 精确测试组**

```bash
cd ai-workspace-backend
go test ./internal/migration -run TestKBActiveVersionMigrationAndInitSQLStayAligned -v
go test ./internal/repository -run 'AsyncOperation|KBRepository' -v
go test ./internal/service -run 'AsyncOperation|BuildEmbedding|DeleteDocument|UploadDocument|RebuildKB|ActiveDocumentVersions' -v
go test ./internal/handler -run 'RAG|BuildRAGFastAPIBody' -v
```

预期：全部 `PASS`。若失败，调用 `systematic-debugging`，先写/确认重现测试再修复。

- [ ] **步骤 2：运行 AI Runtime 精确测试组**

```bash
cd ../ai-service
uv run python -m unittest tests.test_kb_version_fencing -v
uv run python -m unittest tests.test_chroma_client -v
uv run python -m unittest tests.test_meili_client -v
uv run python -m unittest tests.test_hybrid_search -v
uv run python -m unittest tests.test_enterprise_rag -v
uv run python -m unittest tests.test_embedding_config -v
```

预期：全部 `OK`。

- [ ] **步骤 3：逐项运行故障矩阵测试**

以下测试已在前述任务按红—绿顺序创建；此处逐个重新运行，任何失败都先调用 `systematic-debugging` 重现，再做最小修复：

```bash
cd ../ai-workspace-backend
go test ./internal/repository -run 'TestKBRepository(StartBuildRejectsAlreadyActiveTargetVersion|StaleOrUnownedBuildKeepsActiveVersion|PublishRollbackKeepsActiveVersion|ListsActiveVersionsAcrossDocumentStatuses)' -v
go test ./internal/service -run 'TestKBAsyncOperationConsumer(BuildFailureKeepsOldActiveVersion|DoesNotFinishAfterHeartbeatLosesOwnership|GCCancelsCurrentActiveVersion|DeleteFailureKeepsAnchor)' -v
cd ../ai-service
uv run python -m unittest \
  tests.test_kb_version_fencing.KBVersionFencingModelTests.test_retry_cleans_only_inactive_target_version_before_writing \
  tests.test_kb_version_fencing.KBVersionFencingModelTests.test_document_delete_propagates_required_store_failure \
  tests.test_chroma_client.ChromaClientTests.test_delete_version_one_includes_legacy \
  tests.test_hybrid_search.HybridSearchTests.test_active_switch_changes_candidates -v
```

通过条件分别为：同版本 retry 精确收敛且不删 v1；lease/fence/stale publish 保留旧 active；rebuild 的 `PROCESSING/FAILED` 文档仍在 active map；GC current target 不调 FastAPI；document delete 失败保留锚点；真实 Chroma/Meili 错误不伪报成功；legacy v1 可召回并可 GC；active switch 改变候选。测试类名必须与实际测试文件中的类名保持一致；创建测试时按本节名称命名。

- [ ] **步骤 4：运行 Gateway 完整门禁**

```bash
cd ../ai-workspace-backend
gofmt -l \
  internal/model/kb.go \
  internal/migration/migration_test.go \
  internal/repository/kb.go \
  internal/repository/repository_test.go \
  internal/service/kb.go \
  internal/service/async_operation_consumer.go \
  internal/service/async_operation_consumer_test.go \
  internal/service/testutil_test.go \
  internal/handler/rag.go \
  internal/handler/rag_test.go
go vet ./...
go test ./...
go build ./...
```

预期：本轮 Go 文件 `gofmt -l` 无输出；其余命令 exit `0`。

另运行但不批量改写：

```bash
gofmt -l $(git ls-files '*.go')
```

预期：输出为全仓未格式化 Go 文件路径。只记录任务范围外路径，不运行 `gofmt -w .`。

- [ ] **步骤 5：运行 AI Runtime 完整门禁**

```bash
cd ../ai-service
uv sync --frozen
uv run python -m unittest discover -s tests
uv run python -c "import main; print('routes:', len(main.app.routes))"
```

预期：依赖同步 exit `0`；测试 `OK`；应用导入成功并打印 route 数。

- [ ] **步骤 6：运行根目录完整性检查**

```bash
cd ..
git diff --check
git status --short
git diff --name-only -- openapi/ai-workspace.v1.yaml ai-workspace-web
```

预期：`git diff --check` 无输出；最后一条无输出；状态只包含既有 P0-0/P0-1a/P0-1b 和本轮 P0-1c 预期文件。

- [ ] **步骤 7：检查 migration runner 与真实 MySQL schema**

仓库当前没有 `cmd/migrate` CLI；不要调用不存在的命令。先运行 migration package 单测：

```bash
cd ai-workspace-backend
go test ./internal/migration -v
```

随后在已启动的开发 MySQL 容器上创建一次性数据库 `ai_workspace_p0_1c_verify`，使用项目已锁定的 `golang-migrate` CLI 镜像依次执行 up、version、down 1、up 1；DSN 从当前 shell 已注入的开发凭据读取，不打印密码，不修改 `.env`：

```bash
docker exec ai-workspace-mysql mysql -uroot -p"$MYSQL_ROOT_PASSWORD" -e 'CREATE DATABASE IF NOT EXISTS ai_workspace_p0_1c_verify CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;'
docker run --rm --network ai-workspace-network -v "$(pwd)/migrations:/migrations:ro" migrate/migrate:v4.18.3 -path=/migrations -database "mysql://root:${MYSQL_ROOT_PASSWORD}@tcp(mysql:3306)/ai_workspace_p0_1c_verify" up
docker run --rm --network ai-workspace-network -v "$(pwd)/migrations:/migrations:ro" migrate/migrate:v4.18.3 -path=/migrations -database "mysql://root:${MYSQL_ROOT_PASSWORD}@tcp(mysql:3306)/ai_workspace_p0_1c_verify" version
docker run --rm --network ai-workspace-network -v "$(pwd)/migrations:/migrations:ro" migrate/migrate:v4.18.3 -path=/migrations -database "mysql://root:${MYSQL_ROOT_PASSWORD}@tcp(mysql:3306)/ai_workspace_p0_1c_verify" down 1
docker run --rm --network ai-workspace-network -v "$(pwd)/migrations:/migrations:ro" migrate/migrate:v4.18.3 -path=/migrations -database "mysql://root:${MYSQL_ROOT_PASSWORD}@tcp(mysql:3306)/ai_workspace_p0_1c_verify" up 1
```

执行前用 `docker network ls` 核实 compose 实际网络名，并把上述 `ai-workspace-network` 替换成真实名称；这只是环境值核实，不改变实现。预期：version 输出 `13`；down 后为 `12`；再次 up 后为 `13`。一次性数据库清理由用户另行明确授权，本任务不自动删除。

- [ ] **步骤 8：核对部署顺序并记录兼容限制**

最终报告写明：

1. 先执行 migration 13；
2. 在隔离的 blue-green 环境启动新 AI Runtime 与新 Gateway，新 Gateway 只指向新 Runtime；
3. 对该服务对执行 build v2、RAG active switch、document delete 与 version GC smoke tests；
4. smoke tests 通过后，在同一负载均衡切换中把浏览器/API 流量原子切到新 Gateway 服务对；旧 Gateway 与旧 Runtime 作为完整服务对保留回滚窗口；
5. 禁止把新 Runtime 暴露给旧 Gateway：新 DTO 会拒绝旧 build 请求；也禁止把新 Gateway 指向旧 Runtime：旧 Runtime 会忽略额外字段且不执行版本过滤；
6. GC consumer 只有在新服务对内部才能启动领取，不能降级到无版本删除。

如果部署平台不支持服务对级 blue-green 原子切换，本版本不得滚动上线；先补齐平台切流能力，不能通过放宽 DTO 或关闭版本过滤规避。

- [ ] **步骤 9：请求代码审查**

调用 `requesting-code-review`，审查重点：

- publish/GC intent 是否同一 transaction；
- stale owner/fence 是否可能推进 active version；
- 三投影是否存在无 filter fallback；
- legacy v1 查询是否可能被 staged v2 占位；
- version GC 是否可能删除当前 active version；
- 浏览器/OpenAPI/SSE 是否意外变化。

Critical/Important 必须按 `receiving-code-review` 验证并修复后重新运行完整门禁。

- [ ] **步骤 10：最终检查点，不自动提交**

展示：

- 变更文件清单；
- P0-1c 需求逐项覆盖；
- 红—绿测试证据；
- 完整验证命令及真实输出；
- 全仓历史 `gofmt -l .` 非本轮输出（如有）；
- 未执行 commit/push。

只有用户明确要求提交后，才先展示将提交摘要，再执行 commit；commit message 使用简洁中文并按全局 Git 约束处理。

---

## 规格覆盖自检

| 规格要求 | 实现任务 |
|---|---|
| MySQL `active_version` 与 legacy 回填 | 任务 1 |
| lease/fence publish transaction | 任务 2 |
| 原子 GC intent | 任务 3 |
| active map 与 GC 防误删 | 任务 4 |
| build/delete/GC operation DTO | 任务 5 |
| Go RAG 权威传播 | 任务 7 |
| KB lifecycle 收敛到 document delete operation | 任务 6 |
| FastAPI 强制内部 DTO | 任务 8 |
| 版本化 chunk、同版本精确收敛、投影 metadata | 任务 9 |
| Chroma NotFound、版本删除、legacy/active 查询 | 任务 10 |
| Meili version filter 与异步 task | 任务 11 |
| Neo4j 版本化与安全降级 | 任务 12 |
| 全版本删除和指定版本 GC | 任务 13 |
| 三支路 active-only 与 SSE 不变 | 任务 14 |
| 故障矩阵、全量验证、部署顺序、审查 | 任务 15 |

## 类型与命名自检

计划统一使用：

```text
Go model field:            ActiveVersion
DB column:                 active_version
Build payload fact:        TargetVersion
FastAPI/storage field:     content_version
Operation ID field:        operation_id（string）
Fence field:               fencing_token（positive int/int64）
GC operation type:         KB_DOCUMENT_INDEX_GC
GC stable key:             kb-document-index-gc:{document_id}:v{old_version}
RAG internal field:        active_versions: map/dict[string]int
Document delete mode:      delete_all_versions=true
Version GC mode:           delete_all_versions=false + content_version
```

不存在浏览器 `activeVersions` 字段，也不增加公开 source `content_version`。

# API Contract Upgrade 实现计划

> **面向 AI 代理的工作者：** 必需子技能：使用 superpowers:subagent-driven-development（推荐）或 superpowers:executing-plans 逐任务实现此计划。步骤使用复选框（`- [ ]`）语法来跟踪进度。

**目标：** 落地 `AI_Workspace_v2_Upgrade_Plan.md` 第 13 节 API 升级计划中 Go→FastAPI 内部服务契约的 request_id 透传、timeout 分级、retry 策略与 structured error。

**架构：** 保持 Go 后端作为唯一外部 API 层，继续通过 `pkg/fastapi` 统一访问 FastAPI。非流式 JSON 调用增加瞬时错误重试和结构化错误类型；SSE 流仍不自动重试，避免重复输出 token 或 step。

**技术栈：** Go `net/http`、`httptest`、`errors.As`、现有 `pkg/reqid` 和 OpenTelemetry tracecontext。

---

### 任务 1：FastAPI 客户端契约测试

**文件：**
- 创建：`ai-workspace-backend/pkg/fastapi/client_test.go`
- 修改：`ai-workspace-backend/pkg/fastapi/client.go`

- [x] **步骤 1：编写失败测试**

```go
func TestPostForDataReturnsStructuredBusinessError(t *testing.T) {
	_, err := client.PostForData(context.Background(), "/workflow/run", body)
	var apiErr *Error
	if !errors.As(err, &apiErr) {
		t.Fatalf("want structured error")
	}
}
```

运行：`go test ./pkg/fastapi -run "TestPostForData" -count=1`

预期：FAIL，`Error` 未定义。

- [x] **步骤 2：最小实现结构化错误**

新增 `fastapi.Error`，包含 `Path`、`StatusCode`、`Code`、`Message`、`Body`、`Err`，并实现 `Error()` / `Unwrap()`。

- [x] **步骤 3：验证 request_id 透传**

使用 `httptest.Server` 断言 `X-Request-ID` 会从 `context.Context` 传入 FastAPI 请求头。

- [x] **步骤 4：实现 retry 策略**

非流式 JSON 调用最多尝试 2 次；只重试传输错误和 HTTP 502/503/504；HTTP 4xx 不重试。

- [x] **步骤 5：验证客户端测试**

运行：`go test ./pkg/fastapi -count=1`

预期：PASS。

### 任务 2：文档同步与全量验证

**文件：**
- 修改：`AGENTS.md`
- 修改：`CLAUDE.md`
- 修改：`README.md`
- 修改：`ai-workspace-backend/AGENTS.md`
- 修改：`ai-workspace-backend/CLAUDE.md`
- 修改：`AI_Workspace_v2_Upgrade_Plan.md`

- [x] **步骤 1：同步文档**

记录 API 升级已覆盖 request_id、traceparent、timeout、retry 和 structured error。

- [x] **步骤 2：全量验证**

运行：

```bash
cd ai-workspace-backend
go test ./...
go vet ./...

cd ../ai-workspace-web
pnpm run openapi:check
pnpm exec vue-tsc --noEmit
pnpm test
pnpm build
```

预期：全部通过。

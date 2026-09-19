# 外部 API 契约

[文档目录](../docs/README.md) · [SDK](../sdk/README.md)

[ai-workspace.v1.yaml](ai-workspace.v1.yaml) 为 OpenAPI 3.0.3 契约，是 SDK 生成输入。当前描述仓库的部分公开 API，不能假定覆盖全部路由；未描述接口仍需核对 Gateway router/handler 与 Web API。Runtime 内部模型不应直接暴露给浏览器。

## 约定

- JSON 通常包装为 code/message/data；HTTP 200 不等于 Team/Workflow/评测执行成功。
- Workflow 受理返回 202，并要求 Idempotency-Key；事件流保持 Last-Event-ID，UNKNOWN 与 FAILED 不能合并处理。
- Chat/RAG 重新生成带 regenerateMessageId；普通发送带 content/question。message_ids.userId 是用户消息 ID，assistantId 是回复 ID。删除通过所属 session/message 路径。
- SSE 有 token 与 metadata，客户端不能把 sources/usage/title/status/memory/message_ids 当正文。标准生成 SDK 不自动实现应用特定 SSE 消费逻辑。
- 评测 summary/metrics/tokenUsage 是 JSON 编码字符串；用量未知为 null，比较 tokenDelta 可为空，judge 单独记录。
- 常规 Webhook 响应不得包含 Secret；provider llm_config 和 API key 不属于公开契约。

## 修改与检查

接口变化同步 Go route/handler/model、Web API/types/tests、此规范与 SDK 说明。新增状态、可空字段或流 metadata 需更新所有消费者。

根目录执行：

```bash
node scripts/check-openapi-contract.mjs
```

脚本检查指定路径/schema 子集、Workflow 关键字段、本地引用及生成脚本入口；它不是完整 OpenAPI 语法或行为验证。生成客户端前再用合适的 schema 验证器核对规范，并按 [SDK 指南](../sdk/README.md) 验证产物。

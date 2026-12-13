# 外部 API 契约

[文档目录](../docs/README.md) · [SDK](../sdk/README.md)

[ai-workspace.v1.yaml](ai-workspace.v1.yaml) 为 OpenAPI 3.0.3 契约，是 SDK 生成输入。当前描述仓库的部分公开 API，不能假定覆盖全部路由；未描述接口仍需核对 Gateway router/handler 与 Web API。Runtime 内部模型不应直接暴露给浏览器。

## 约定

- JSON 通常包装为 code/message/data；HTTP 200 不等于 Team/Workflow/评测执行成功。
- Workflow 受理返回 202，并要求 Idempotency-Key；事件流保持 Last-Event-ID，UNKNOWN 与 FAILED 不能合并处理。
- Chat/RAG 重新生成带 regenerateMessageId；普通发送带 content/question。重新生成仅在完整成功且历史未变时提交，失败时保留旧分支。message_ids.userId 是用户消息 ID，assistantId 是回复 ID。删除通过所属 session/message 路径。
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


2026-10 更新：新增 000015_nullable_llm_usage，保留已有数据并允许 llm_call_log 的 token/cost 与 chat_message、rag_message 的 token_count 为 NULL。部署前核对迁移版本、备份并显式升级；不要重跑 init.sql。down 将 NULL 转为零，会丢失“未采集”语义。公开日志与消息字段可空，成本汇总增加 unknownCalls；SDK/客户端必须保留 null，不能转成零。Memory 抽取禁止公共 llm_config，工作流嵌套资源与凭据只在内部执行请求传递。

调用、成本汇总、模型排名与审计查询的 from/to 支持 RFC3339 时间边界，起点包含、终点不包含；Web 按用户本地日期发送当日零点与次日零点，避免与容器 UTC 跨日时漏记录。旧 YYYY-MM-DD 参数保持服务器日期语义（结束日期包含）。按日聚合标签仍使用服务器日期。

## 2026-12 契约

新增 Chat/RAG 历史列表与 Agent 流定义。replyToMessageId 是可选的原问题 ID，省略时禁止回退。Agent 的 error 帧表示失败，DONE 仅结束传输。Webhook 要求签名、Unix 秒时间戳和事件 ID，调用方需检查业务状态。

Agent 流成功需要唯一非空答案和结束帧。Team 调用日志按步骤记录。用量字段可独立为 null，缺价时 cost 为 null，unknownCalls 统计用量或成本不完整的调用。

# AI Workspace SDK

[文档目录](../docs/README.md) · [规范说明](../openapi/README.md) · [生成脚本](../scripts/README.md)

SDK 从 [ai-workspace.v1.yaml](../openapi/ai-workspace.v1.yaml) 生成；规范目前覆盖部分公开 API，生成客户端并非全部产品能力。生成产物位于 sdk/generated/typescript 与 sdk/generated/python，修改应优先回到规范，不手工维护生成代码作为另一份契约。

## 生成

从仓库根目录执行，需要 Node/npx、Generator CLI 所需 Java 和网络：

```bash
node scripts/check-openapi-contract.mjs
./scripts/generate-sdk.sh
```

Windows PowerShell：

```powershell
node scripts/check-openapi-contract.mjs
.\scripts\generate-sdk.ps1
```

可传入规范和输出目录，参数见脚本说明。当前未锁定 generator 版本，记录所用版本；生成前保留人工改动，生成后检查两种客户端的输出与各自构建/导入，不把脚本返回成功当成完整 SDK 验证。发布与包注册不在当前脚本中自动执行。

## 消费者必须处理的语义

- code/message/data 包装与业务 status 分开判断。Team 的 status/errorMsg 决定执行结果。
- Chat/RAG 新发送使用 content/question，重新生成使用 sessionId + regenerateMessageId。完整成功且历史未变时服务端才原子替换目标回合及后续历史。收到 message_ids 后更新本地分支，缺失确认时重新拉取。
- SSE message_ids 包含持久化 userId/assistantId，前者是消息 ID；部分回答可先保存并下发 ID 再报告错误。客户端需自行实现流增量解析和 metadata 处理。
- 单条删除走所属 session/message DELETE，不是本地隐藏。
- Workflow 接受幂等键并返回异步 run；按持久化事件游标重放，不自动重跑 UNKNOWN 副作用。
- Evaluation summary、metrics、tokenUsage 保持 JSON 编码字符串；未知 usage 为 null，tokenDelta 可空，judge 用量与目标分开。不能把缺失信息变成零。
- 评测浏览器覆盖仅 top_k、temperature、model、judge_model、enable_web_search；目标定义、索引版本、工具与凭据由 Gateway 解析，不由 SDK 注入。

集成测试使用隔离资源和测试凭据，不把 token/API key 编入生成产物或 README。


2026-10 更新：新增 000015_nullable_llm_usage，保留已有数据并允许 llm_call_log 的 token/cost 与 chat_message、rag_message 的 token_count 为 NULL。部署前核对迁移版本、备份并显式升级；不要重跑 init.sql。down 将 NULL 转为零，会丢失“未采集”语义。公开日志与消息字段可空，成本汇总增加 unknownCalls；SDK/客户端必须保留 null，不能转成零。Memory 抽取禁止公共 llm_config，工作流嵌套资源与凭据只在内部执行请求传递。

调用、成本汇总、模型排名与审计查询的 from/to 支持 RFC3339 时间边界，起点包含、终点不包含；Web 按用户本地日期发送当日零点与次日零点，避免与容器 UTC 跨日时漏记录。旧 YYYY-MM-DD 参数保持服务器日期语义（结束日期包含）。按日聚合标签仍使用服务器日期。

## 2026-12 客户端兼容

历史回答的 replyToMessageId 可缺省，不能据相邻位置推断。Agent 流以 error 或 answer 判定执行结果，DONE 只结束传输。Webhook 签名请求必须带 Timestamp 和 Event-ID，按 [OpenAPI](../openapi/ai-workspace.v1.yaml) 中的完整头名发送。

Webhook 请求使用 `X-AI-Workspace-Signature` 或 `X-Webhook-Signature`，只传其中一个且不得重复。两个 OpenAPI 安全方案都需要逐次计算签名。将 `v1\n{timestamp}\n{eventId}\n` 与原始请求体字节拼接，用端点密钥计算 HMAC-SHA256，发送 `sha256=` 加小写十六进制摘要。时间戳使用 Unix 秒，允许前后五分钟偏差。重试沿用事件 ID，重复事件返回业务码 409。

成本汇总新增 `promptTokens`、`completionTokens`、`avgLatencyMs`、`failedCalls`，原有 `avgLatency` 和 `errorCalls` 仍可用。若 `unknownCalls` 大于零，展示已采集部分时要标明存在缺失。

Agent 流必须有唯一非空 answer 和 [DONE]。手动停止、业务错误和传输截断均不能报告成功。各用量字段分别累计，保留 null。unknownCalls 包含缺价调用，Team 按已执行步骤记录调用。

模型排行在查询范围内有多种计价币种时按调用数降序，单币种按费用降序。混币种行的 totalCost 为 null，按 costsByCurrency 显示小计。usageUnknownCalls 仅统计用量缺失，priceUnknownCalls 统计已采集用量但缺价的调用。

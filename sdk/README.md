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
- Chat/RAG 新发送使用 content/question，重新生成使用 sessionId + regenerateMessageId。服务端回退目标回合和后续历史并保存一次原问题。
- SSE message_ids 包含持久化 userId/assistantId，前者是消息 ID；部分回答可先保存并下发 ID 再报告错误。客户端需自行实现流增量解析和 metadata 处理。
- 单条删除走所属 session/message DELETE，不是本地隐藏。
- Workflow 接受幂等键并返回异步 run；按持久化事件游标重放，不自动重跑 UNKNOWN 副作用。
- Evaluation summary、metrics、tokenUsage 保持 JSON 编码字符串；未知 usage 为 null，tokenDelta 可空，judge 用量与目标分开。不能把缺失信息变成零。
- 评测浏览器覆盖仅 top_k、temperature、model、judge_model、enable_web_search；目标定义、索引版本、工具与凭据由 Gateway 解析，不由 SDK 注入。

集成测试使用隔离资源和测试凭据，不把 token/API key 编入生成产物或 README。

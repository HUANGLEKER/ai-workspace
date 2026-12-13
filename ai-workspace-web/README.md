# Web 使用与维护

[项目目录](../docs/README.md) · [编码约束](AGENTS.md)

Vue/TypeScript 提供页面和客户端状态。目录职责：`src/views` 为产品页，`src/layout` 为工作台壳层，`src/components` 为复用控件，`src/api` 为 REST/SSE，`src/stores` 为 Pinia，`src/composables` 为交互逻辑，`src/router` 为权限与路由。

## 开发

在本目录运行，先准备可用 Gateway：

```bash
pnpm install --frozen-lockfile
pnpm dev
```

Node 22、pnpm 11.5.0；精确依赖见 [package.json](package.json)。[vite.config.ts](vite.config.ts) 使用 3000 端口并将 `/api` 代理到 localhost:8080。若 Docker Web 已占用 3000，先停止该 Web 服务或显式选择不同开发端口，不停止数据库。

容器由 [Dockerfile](Dockerfile) 构建静态 dist，再由 [nginx.conf](nginx.conf) 提供 SPA 回退、静态资源缓存和 API/SSE 代理。容器不挂载源码，修改必须重新构建；见 [部署指南](../docs/operations/deployment.md)。

## 状态与操作

- 导航唯一入口为 [navigation.ts](src/layout/navigation.ts)，新增页同步 router/权限；布局偏好统一处理默认值和无效存储。
- 普通请求用 request.ts，流用 sse.ts；authSession.ts 共用刷新，userScope.ts 隔离注销前在途结果。
- conversationRun.ts 将流绑定会话/轮次；切换、卸载先失效再 abort，手动停止保留部分回答。
- 重生成传服务端消息 ID，删除请求成功才更新界面；已有会话模型显示绑定值。消息 ID metadata 与账户 ID 不同。
- Team 列表读取分页响应中的 `records`，兼容旧 `list` 字段。运行结果以 `status` 为准。Evaluation 先解析 JSON 编码字符串，未知 usage 显示未采集。
- Workflow 保持幂等键与事件重放游标。编辑已保存的画布时，新增节点会避开已有 ID，保存会保留连线的端点、标签、分支条件和 `data`。改动后可通过[画布回归测试](src/components/workflow/__tests__/WorkflowCanvas.spec.ts)核对。
- Markdown 走现有清理管道；图标按钮应有可访问名称，抽屉/弹窗保持焦点与键盘语义。

## 检查与排查

```bash
pnpm run openapi:check
pnpm exec vue-tsc --noEmit
pnpm test
pnpm build
```

空白页先看浏览器控制台与资源响应，再查路由；401 看刷新/用户版本与 Gateway；流无增量检查 fetch parser 及两层 nginx 缓冲。重新构建后刷新浏览器，不能用开发服务结果替代 Docker 验证。

页面行为变更还需按 [验证指南](../docs/verification/README.md) 检查桌面、手机、错误/取消和可访问性。不要把能打开首页当成全站验收。


## 安全边界与用量（2026-10）

用户配置的 HTTP 工具、工作流 HTTP/Webhook 与 SSE MCP 只允许公网目标，内网/loopback/保留 IP 被拒绝，DNS 固定连接且保留 HTTPS 校验。需要内部资源时使用 Gateway 授权的 RAG/Agent 节点；不要填写内部 Runtime URL。工作流不会委托 stdio MCP。

代码节点使用受限 AST 表达式：常量、JSON 变量、索引、比较、条件、基础算术及 len/min/max/sum/str/int/float/bool/list/dict/sorted/fail；禁止属性访问、任意调用、幂、推导式，结果最多 16384 项/字符，数值最多 256 bit。retry 为 0—10 次。模型必须启用，API 地址和密钥必须同时配置；密钥仅随内部执行请求传递。

Memory 抽取使用公开 camelCase 请求（兼容原 snake_case），可选 model 只引用注册模型；llm_config 从浏览器传入会被拒绝。该接口执行用户分钟、每日额度和模型限流。

Chat/RAG 每个 provider 轮次发送一帧 usage。[conversationRun.ts](src/composables/conversationRun.ts) 按回答累计各轮用量。有轮次未采集时，用量条显示“未知”，已采集的零值显示 0。调用日志 promptTokens/completionTokens/totalTokens/cost 及消息 tokenCount 可空。成本汇总的 unknownCalls 表示用量未采集调用数，汇总仅包含已知部分。历史旧记录无法恢复缺失用量。

既有数据库按版本依次应用 000015_nullable_llm_usage 和 000016_conversation_reply_link，详见[迁移说明](../ai-workspace-backend/migrations/README.md)。

调用、成本汇总、模型排名与审计查询的 from/to 支持 RFC3339 时间边界，起点包含、终点不包含；Web 按用户本地日期发送当日零点与次日零点，避免与容器 UTC 跨日时漏记录。旧 YYYY-MM-DD 参数保持服务器日期语义（结束日期包含）。按日聚合标签仍使用服务器日期。

## 身份与会话一致性

标签页绑定当前凭据。其他标签页换号、退出或刷新令牌后，旧页清理私有状态并回到根路由重新加载，未保存的草稿可能丢失。REST、SSE 和上传在发送前校验身份。RAG 切库立即清空旧列表，选择和发送都校验 kbId。

重新生成依据 replyToMessageId 定位原问题，旧消息无关联或原问题已删除时不可用。收到 message_ids 后确认回退，缺少该帧时从服务端恢复历史。若首个 token 前请求失败且历史刷新也失败，页面保留原有消息。若已收到部分回答，恢复时保留未落库内容并避免重复展示。

Node 26 若内置 localStorage 与 jsdom 冲突，可仅在测试进程设置 NODE_OPTIONS=--no-experimental-webstorage。

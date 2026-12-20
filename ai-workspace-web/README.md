# Web 使用与维护

[项目目录](../docs/README.md) · [设计规范](../DESIGN.md) · [编码约束](AGENTS.md)

React 19 / TypeScript + Tailwind CSS v4 + Radix UI + TanStack Router/Query/Table + Zustand + `@xyflow/react` 构建工作台页面与状态（Precision Slate 设计系统，见 [DESIGN.md](../DESIGN.md)）。目录职责：`src/pages` 为 24 条产品路由页，`src/features` 为领域复合模块（`conversation/` 共享 Chat/RAG 分栏与引用检查器、`workflow/` 全屏 DAG 编排 Studio），`src/layout` 为 `AppLayout` 壳层、`BrandMark`、平板子导航条、Radix `Sheet` 移动端抽屉与 `Cmd/Ctrl+K` 命令面板，`src/styles` 为 `global.css` 语义令牌与 `design.ts` 尺寸契约，`src/components/ui` 为 Radix + CVA + TanStack Table 复用控件（`PageShell`/`PageHeader`/`PageToolbar`/`StatStrip`/`DataTable`/`Dialog`/`ConfirmDialog`/`PromptDialog`/`Sheet`/`StatusBadge`/`EmptyState`/`ErrorState`/`InlineAlert`/`Skeleton`/`Tooltip`/`FormField`），`src/api` 为 REST/SSE，`src/stores` 为 Zustand 认证/主题与 `userScope`，`src/lib/queryClient.ts` 为 TanStack Query 客户端，`src/composables` 为对话轮次控制，`src/router` 为 TanStack Router 路由与 RBAC 守卫，`e2e/` 为 Playwright 端到端测试。

## 开发

在本目录运行，先准备可用 Gateway：

```bash
pnpm install --frozen-lockfile
pnpm dev
```

Node 26、pnpm 12.30.1；精确依赖见 [package.json](package.json)。[vite.config.ts](vite.config.ts) 使用 3000 端口并将 `/api` 代理到 localhost:8080。若 Docker Web 已占用 3000，先停止该 Web 服务或显式选择不同开发端口，不停止数据库。

部署时先执行 `pnpm install --frozen-lockfile` 和 `pnpm run build`。[Compose 的 web 服务](../docker-compose.app.yml) 将本次生成的 `dist/index.html`、`dist/assets/` 和 [nginx.conf](nginx.conf) 打包到 Nginx 镜像，提供 SPA 回退、静态资源缓存和 API/SSE 代理。每次更新都要先重新编译，再构建镜像。详见[部署指南](../docs/operations/deployment.md)。

## 状态与操作

- 导航唯一入口为 [navigation.ts](src/layout/navigation.ts)，新增页同步 TanStack Router 与管理员守卫；壳层与页面宽度统一消费 [design.ts](src/styles/design.ts)。
- 普通请求用 `request.ts`，流用 `sse.ts`；`authSession.ts` 共用刷新，`userScope.ts` 在注销或跨标签页切号时同步清理 Zustand 与 `queryClient`。
- `conversationRun.ts` 将流绑定会话/轮次；切换、卸载先失效再 abort，手动停止保留部分回答。
- 重生成传服务端消息 ID，删除请求成功才更新界面；已有会话模型显示绑定值。消息 ID metadata 与账户 ID 不同。
- Team 运行结果以 `status`/`errorMsg` 为准。Evaluation 先解析 JSON 编码字符串，未知 usage 显示“未采集”。
- Workflow 基于 `@xyflow/react` 编排，保持幂等键与事件重放游标。
- Markdown 走 `DOMPurify` 清理管道并同步亮/暗色 Mermaid 主题；确认/输入交互统一使用 `ConfirmDialog`/`PromptDialog`（不用原生 `window.confirm`/`window.prompt`）；图标按钮提供 `aria-label` 与 `Tooltip`，抽屉/弹窗基于 Radix `Dialog`/`Sheet` 原语保持焦点与键盘语义。

## 检查与排查

```bash
pnpm run openapi:check
pnpm run typecheck
pnpm run lint
pnpm test
pnpm run test:language
pnpm run test:e2e
pnpm run build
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

## Motion 选中反馈

Web 使用 Motion for React 15.0.3。切换产品域、桌面二级导航或分段筛选时，当前选中标记在 180ms 内移动到新位置。启用系统的减少动态效果偏好后，标记立即切换。实现见 [SelectionIndicator](src/components/ui/selection-indicator.tsx)。

## 登录滑块验证

拼图和滑轨按背景图原始像素换算，起点取 tileX，纵向位置取 tileY。一次性 captchaToken 随登录请求消费，密码错误后自动换题，重新验证后再提交。

## 工作流与用量统计

条件节点提供是、否和默认三个出口。加载旧图时，编辑器将 yes/no、1/0 和 else/* 映射到对应出口。HTTP 节点切换到不支持自动重试的方法时会清除重试设置。工作流事件流只在成功处理事件后更新 Last-Event-ID，异常帧触发重连，每次订阅仅通知一次终态。

模型排行的“未采集用量”列统计 usageUnknownCalls。仅缺模型单价的调用计入 priceUnknownCalls。

### Mermaid 布局与减少动效

Vite 将 Mermaid 对 elkjs/lib/elk.bundled.js 的引用定向到 src/lib/mermaidElk.ts。只有使用 ELK 布局的图表才会请求同源、带内容哈希的 elk-worker.min-*.js。绘图回调和 DOM 留在主线程，每次布局完成或失败后释放 Worker。升级 Mermaid 或 elkjs 时保持版本兼容并运行 Playwright 的 ELK 用例。700 kB 阈值用于检查主线程分包，Worker 资源大小另行核对。

global.css 末尾的 prefers-reduced-motion 规则覆盖应用和 body 下的弹层。新增动画后验证系统偏好动态切换，避免行内动画样式覆盖减少动效设置。

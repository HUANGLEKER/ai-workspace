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
- Team 使用运行 status；Evaluation 先解析 JSON 编码字符串，未知 usage 显示未采集。Workflow 保持幂等键与事件重放游标。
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

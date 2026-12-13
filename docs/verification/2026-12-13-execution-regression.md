# 2026-12-13 执行、检索和会话回归

[验证目录](README.md) · [跨层契约](../architecture.md#执行结果与索引发布) · [部署与迁移](../operations/deployment.md)

本轮在现有 Compose 环境更新了 Gateway、Runtime、Web 及共享 Runtime 网络的代理容器。未清理业务卷。以下是本轮证据，后续版本须重新执行。

| 编号 | 验证方法 | 实测结果 |
|---|---|---|
| 01 审批 | 容器内分别调用顶层可靠审批、retry 内审批、Legacy 审批 | 依次为 APPROVAL_REQUIRED、FAILED、failed，下游未执行 |
| 02 Webhook | 同一 Gateway 镜像使用临时空 MySQL 库，签名调用两个事件和一次重复事件 | 两个不同的成功 run，重复事件业务码 409。加入审批后业务码 400，未新增步骤 |
| 03 单次投递 | Go 测试模拟 502、传输失败及 307 重定向 | Agent、Team、Evaluation 和同步工作流不重放，流式重定向也只发送一次 |
| 04 对话回退 | Chat、RAG Repository 测试及浏览器合成历史 | 删除问题后不能回退其他问题。交错回答受保护，关联缺失时按钮禁用 |
| 05 Agent | Gin Handler 使用模拟 SSE，核对运行表和调用日志 | 成功、部分回复后错误、取消、截断、无答案和未知用量均符合预期 |
| 06 空构建 | 模拟空切片与不一致的文档、版本、数量和图引用 | 失败不替换旧活动版本，不回收有效索引 |
| 07 关键词 | 真实 Meilisearch 临时索引写入、等待 task、按词查询 | 业务 ID 42:2:0 正确返回，v1 查询不命中 v2 |
| 08 多标签 | 同源两个浏览器标签切换合成身份 | 旧页面清除旧对话并返回新账号首页，旧请求无法覆盖新身份 |
| 09 版本 | 真实 Chroma 临时集合让未发布 v2 的相似度高于旧版 | top_k=1、活动版本为 v1 时仍命中旧版，切到 v2 后命中新版 |
| 10 切库 | 浏览器模拟 B 库列表延迟 7.5 秒 | 选择 B 后 A 的会话和正文立即消失，B 到达前新建按钮禁用 |

## 检查记录

- Gateway 执行 `go test -p 1 -count=1 ./...`、`go vet -p 1 ./...`、`go build -p 1 ./...` 和 `gofmt -l .`。全部通过，格式检查无输出。
- Runtime 执行虚拟环境中的 `python -B -m unittest discover -s tests`，110 项通过。导入 main 得到 20 个路由。
- Web 执行 `node scripts/check-openapi-contract.mjs`（仓库根目录），34 个指定路径、28 个指定 schema 通过。vue-tsc --noEmit 通过。Node 26 仅在 Vitest 进程设置 `NODE_OPTIONS=--no-experimental-webstorage`，63 个文件、447 项通过。Docker Web 构建包含生产打包。
- 隔离 MySQL 表验证 000016 升级、关联写入及降级后行数。已有库先备份消息表及迁移记录，从 15 升至 16，dirty=false，两表原行数不变。既有库未执行回退。
- Compose 配置校验、三个应用镜像构建和运行镜像 ID 核对通过。9 个容器运行，两个 nginx 配置检查通过，Web、Gateway、Runtime live 和 mTLS ready 正常。

浏览器在隔离源使用部署后的静态资源与合成 API 数据，真实 Web 入口另验证至登录页。没有调用付费模型、真实 OCR 或外部写入工具。测试用临时数据库、索引、集合和服务已清理。Webhook 仍同步返回，若进程在事件接收和结果保存之间退出，需先对账。

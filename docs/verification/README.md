# 验证与 CI

[文档目录](../README.md) · [部署验证](../operations/deployment.md)

[2026-12-13 十项审查问题的回归与部署验证](2026-12-13-execution-regression.md)

## 本地检查

在各服务目录执行，不把多服务 cd 连续写在同一工作目录中。

| 层 | 检查命令 |
|---|---|
| Web | pnpm run openapi:check；pnpm exec vue-tsc --noEmit；pnpm test；pnpm build |
| Gateway | gofmt -l .（应无输出）；go vet ./...；go test ./...；go build ./... |
| Runtime | uv sync --frozen；uv run python -m unittest discover -s tests；uv run python -c "import main; print('routes:', len(main.app.routes))" |
| Proxy | 配置静态核对、带 secrets 的 nginx -t、mTLS 正反例、SSE 透传 |
| 文档 | AGENTS/CLAUDE 配对一致、相对路径/链接、过时描述、git diff --check |

[CI](../../.github/workflows/ci.yml) 执行 Go 格式/vet/test/build、Web 契约/类型/Vitest/build，以及 Python 3.13 冻结安装、unittest 和导入检查。Docker 发布和真实浏览器验收需单独执行。OpenAPI 检查覆盖部分文本契约和引用，完整 schema 验证及生成的 SDK 运行测试需另外安排。

## 测试分层

- 单元/回归：mock 外部模型与存储，覆盖失败、权限、取消、竞态、未知 usage，不产生真实费用。
- 集成：隔离数据库/索引验证事务、schema、活动版本、删除与重试。SQLite 测试通过不等于真实 MySQL JSON/锁行为已验证。
- 部署冒烟：镜像版本、端口、容器、TLS、健康检查和真实依赖。
- 浏览器：登录与角色、桌面/手机、暗色、键盘/焦点、空/错/加载/长内容、真实操作后刷新。完整屏幕阅读器验收单独记录。

## 本次操作逻辑的关键回归清单

| 流程 | 应观察的结果 |
|---|---|
| 生成中切换/离页 | 旧内容、title 和延迟完成不污染新会话 |
| 注销再登录 | 私有 store 清空，旧请求/刷新不恢复账号 A 内容 |
| 重新生成早期消息 | 服务端分支回退，刷新无旧回答和重复问题 |
| 删除单条消息 | 刷新仍删除，其他用户无法越权删除 |
| 绑定模型 | UI 与真实请求模型一致，禁用模型明确拒绝 |
| 断流/错误 | 已收内容保留，持久化 ID 和终态正确 |
| RAG/Memory | 引用完整、活动版本正确、禁用记忆不召回、global 不跨用户 |
| Team | 成员真实执行、结果传递、失败/预算耗尽不伪成功 |
| Workflow | 幂等、取消、审批、重放和 UNKNOWN 副作用边界 |
| Evaluation | 目标快照、失败统计、usage null 与 judge 分离 |

使用专门测试资源；只清理自己创建的测试数据，不删用户原记录。注销测试需要可恢复登录条件，不因验证随意重置用户密码。故障注入优先隔离环境，不中断用户正在使用的外部服务。

## 证据记录

记录提交号、环境、时间、命令与退出码、通过/失败数、浏览器尺寸与实际步骤。分别标注通过、失败、未执行和受阻；健康探针不能替代业务验收，历史报告不能继承为本轮通过。

本目录的日期文件和根 review 目录是历史记录，保留原始结论。新验收另建日期记录，不修改历史结果使其看似通过。

- [2026-10-10 安全修复与 Docker 功能验收](2026-10-10-security-acceptance.md)：真实部署证据、回归范围和浏览器工具限制。

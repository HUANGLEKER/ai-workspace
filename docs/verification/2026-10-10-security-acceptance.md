# 2026-10-10 安全修复与 Docker 功能验收

本次修复范围的真实部署功能验收通过。验收使用现有 `aiworkspace` Compose 项目、原有私密配置及数据卷；没有清空业务数据。已有 Chrome 的 computer-use 验收仍受 Codex Windows 沙箱 ACL 初始化错误阻塞，页面验证改用独立 Edge 自动化会话，不能视为已检查用户原 Chrome 会话或全站可访问性。

## 修复范围

- Workflow code 改为有界 AST 解释器；用户 HTTP/Webhook/工具和 SSE MCP 限制公网地址并固定 DNS 解析连接地址。
- 公共 Memory 抽取禁止提供内部模型配置；Provider 禁止混配地址与默认密钥。
- Gateway 解析工作流模型与所属 RAG/Agent 执行快照，凭据不进入公共定义、检查点或评测配置。
- 普通 Runtime 传输错误恢复一次重试，可靠 operation 保持不自动重放。
- Chat/RAG 多轮 usage 累计，缺失 token/cost 保留 null，页面显示未采集和不完整汇总。
- 真实 MySQL 验收新增发现并修复：工作流 JSON 空字符串、JSON 重排导致定义哈希冲突、Agent 空记忆列表编码为 null。
- 浏览器跨午夜验收新增发现并修复：本地日期与容器 UTC 日期不同导致今日调用漏显示。Web 发送 RFC3339 起止时间；时间上界不包含，旧日期参数保持兼容。

## 验证证据

以下命令在对应服务目录或仓库根目录实际执行：

| 检查 | 结果 |
|---|---|
| Gateway `go test ./...`、`go vet ./...`、`go build ./...` | 最终业务改动后通过 |
| Gateway `gofmt -l` | 收尾格式修正后无输出 |
| Web `pnpm exec vue-tsc --noEmit`、`pnpm test` | 通过，62 文件、433 测试 |
| Web Docker 构建内 `pnpm run build` | vue-tsc 和 Vite 构建通过 |
| Runtime `uv run python -m unittest discover -s tests`、导入 main | 连续修复过程中 101 测试通过、20 路由；此后 Runtime 未更改 |
| `node scripts/check-openapi-contract.mjs` | 31 路径、27 schema 通过 |
| `git diff --check`、AGENTS/CLAUDE 对照 | 无 diff 空白错误，5 对指南一致 |
| Compose `config --quiet`、build、up | 成功，沿用现有项目及卷 |
| Compose ps、`GET /health` | 9 个容器 running；配置了健康检查的容器均 healthy；Gateway 返回 UP |
| `uv run --no-project --with playwright python -X utf8 -u scripts/docker-security-acceptance.py` | 最终完整运行 exit 0，临时资源清理成功 |

验收脚本通过 Web nginx 调用实际 Gateway、MySQL、mTLS Runtime 和已配置模型，验证：Memory 内部配置覆盖拒绝；Workflow 合法表达式、安全拒绝终态、重复幂等键；他人 KB 与缺失模型拒绝；Chat/RAG SSE 消息 ID、来源先于 token、token 用量及消息落库；可靠 LLM 与授权嵌套 RAG/Agent 节点。

Edge 154.0.4258.62 实际执行新建聊天、发送并显示回复、调用记录默认本地日期筛选、缺失用量显示、390×844 移动视口无文档横向溢出；未产生 pageerror。桌面与移动截图输出到系统临时目录，桌面截图确认当天新记录可见。缺失用量 UI 检查使用本轮隔离用户的 NULL 日志夹具，并非声称模型提供方实际缺失 usage。

最终应用镜像：

- backend: `sha256:facf8815cd12b11d0a00bca55a726c1c3c2588d8ab5fe7b33362d424742d476c`
- web: `sha256:e422795ac43a0d79daa7cf7963e8866a571c20e9aeb328bf18e5222a1d635369`

数据库已在前序部署操作中备份并显式升级至迁移 15（非 dirty），本轮新增兼容修复无需额外迁移。重建使用 `build --build-arg GOPROXY=https://goproxy.cn,direct backend web`，更新使用 `up -d --no-deps backend web`，均带现有两份 Compose 文件及 `-p aiworkspace`。

## 边界

本报告覆盖本次修复的功能链路，不代表全站零缺陷。上传/OCR、全部页面、完整屏幕阅读器及用户现有 Chrome 会话没有完成本轮端到端验收；取消、竞态和 DNS 异常等边界主要依赖针对性回归测试。日期查询已按本地日界限过滤，按日聚合标签仍使用服务器日期。测试用户与业务资源已清理，审计记录保留。Codex 配置修复及其备份位于仓库外，不包含在项目提交中。

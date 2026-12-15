# 项目文档总目录

文档按职责划分：README 面向开发和运维，AGENTS/CLAUDE 面向编码代理；接口细节以 OpenAPI 与代码为准。不要在多个页面复制凭据或维护互相矛盾的启动命令。

| 层 | 使用与维护文档 | 代理约束 |
|---|---|---|
| 整体项目 | [项目首页](../README.md)、[架构](architecture.md) | [根指南](../AGENTS.md) |
| Web | [README](../ai-workspace-web/README.md)、[设计规范](../DESIGN.md) | [AGENTS](../ai-workspace-web/AGENTS.md) |
| Gateway | [README](../ai-workspace-backend/README.md) | [AGENTS](../ai-workspace-backend/AGENTS.md) |
| AI Runtime | [README](../ai-service/README.md) | [AGENTS](../ai-service/AGENTS.md) |
| Runtime 代理 | [README](../ai-runtime-proxy/README.md) | [AGENTS](../ai-runtime-proxy/AGENTS.md) |
| 数据/索引 | [数据层](../database/README.md)、[初始化](../database/sql/README.md)、[迁移](../ai-workspace-backend/migrations/README.md) | 根与 Gateway 指南 |
| API/SDK/脚本 | [OpenAPI](../openapi/README.md)、[SDK](../sdk/README.md)、[脚本](../scripts/README.md) | 根指南与受影响服务指南 |
| 基础设施/部署 | [运维目录](operations/README.md)、[部署](operations/deployment.md)、[mTLS](operations/ai-runtime-mtls.md) | 根与代理指南 |
| 验证/CI | [验证指南](verification/README.md)、[CI](../.github/workflows/ci.yml) | 受影响层的验收要求 |

## 文档维护规则

- 修改代码时更新受影响层的 README、接口、配置和部署说明；每组 AGENTS.md/CLAUDE.md 保持逐字一致。
- 相对链接从当前文档目录解析。命令注明工作目录、环境前提和是否改变数据；不要提供默认执行全库回滚的快捷命令。
- 功能说明区分实现、约束和未验收事项；健康探针、单元测试、真实业务端到端分别报告。
- `superpowers/` 保存设计与计划，`verification/` 下日期文件和根 `review/` 保存历史记录。历史内容不自动成为当前操作指南，不为更新指南改写历史结果。
- 本轮目录建设只补维护入口，不给每个源码子目录制造重复代理文档；源码分层由所属服务 README 和代理指南覆盖。

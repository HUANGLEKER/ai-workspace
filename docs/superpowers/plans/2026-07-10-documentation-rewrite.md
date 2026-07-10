# AI Workspace 文档体系全面重写实现计划

> **面向 AI 代理的工作者：** 必需子技能：使用 superpowers:subagent-driven-development（推荐）或 superpowers:executing-plans 逐任务实现此计划。步骤使用复选框（`- [ ]`）语法来跟踪进度。

**目标：** 依据当前仓库事实，从零重写 README 及根目录、三个服务目录的代理说明，并保证每组 CLAUDE.md 与 AGENTS.md 完全一致。

**架构：** README 作为使用、部署和项目导航入口；根代理文档维护跨服务约束；子项目代理文档只维护服务内部结构、约定与验证方式。现有文档不作为保留基线，所有技术事实从实现、配置、构建脚本、Compose、迁移和 CI 重新核验。

**技术栈：** Markdown、Mermaid、PowerShell、Git diff、仓库原生构建与测试命令

---

## 文件结构

- 修改：`README.md`，面向使用者的产品、架构、启动、配置、验证和故障排查入口。
- 修改：`CLAUDE.md`、`AGENTS.md`，完全一致的跨服务代理规范。
- 修改：`ai-workspace-web/CLAUDE.md`、`ai-workspace-web/AGENTS.md`，完全一致的前端开发规范。
- 修改：`ai-workspace-backend/CLAUDE.md`、`ai-workspace-backend/AGENTS.md`，完全一致的 Go 后端开发规范。
- 修改：`ai-service/CLAUDE.md`、`ai-service/AGENTS.md`，完全一致的 AI 服务开发规范。

### 任务 1：建立事实清单

- [ ] 核验 `package.json`、`go.mod`、`pyproject.toml`、Makefile、`.env.example` 中的版本、命令和配置入口。
- [ ] 核验两个 Compose 文件中的服务、端口、网络、卷与可选 profile。
- [ ] 核验 Go 路由、FastAPI 路由、数据库迁移、前端导航和共享组件。
- [ ] 核验 CI 的实际门禁命令。

### 任务 2：重写 README

- [ ] 写入产品定位、能力地图和三服务架构。
- [ ] 写入目录导航、本地启动、容器启动、配置和数据库维护。
- [ ] 写入测试矩阵、安全提示、文档导航和故障排查。
- [ ] 扫描 README 中不存在的路径、旧技术栈和 Sprint 叙述。

### 任务 3：重写根代理文档

- [ ] 写入子项目文档路由、服务边界和跨服务契约。
- [ ] 写入资源归属、迁移联动、安全、限流、审计和验证规则。
- [ ] 将 `CLAUDE.md` 的最终内容原样同步到 `AGENTS.md`。

### 任务 4：重写前端代理文档

- [ ] 写入 Vue 应用结构、API/SSE 约定、UI 复用、导航权限和测试规则。
- [ ] 将 `ai-workspace-web/CLAUDE.md` 原样同步到 `ai-workspace-web/AGENTS.md`。

### 任务 5：重写 Go 后端代理文档

- [ ] 写入 handler/service/repository 分层、资源归属、FastAPI 客户端、迁移和中间件规则。
- [ ] 将 `ai-workspace-backend/CLAUDE.md` 原样同步到 `ai-workspace-backend/AGENTS.md`。

### 任务 6：重写 AI 服务代理文档

- [ ] 写入路由、LLM provider、RAG/Embedding/Memory/Agent/Workflow/Evaluation 边界与降级策略。
- [ ] 将 `ai-service/CLAUDE.md` 原样同步到 `ai-service/AGENTS.md`。

### 任务 7：验证

- [ ] 使用文件哈希验证四组 CLAUDE.md 与 AGENTS.md 完全一致。
- [ ] 使用 `rg` 扫描 TODO、过时 Sprint 主体、Spring Boot、Element Plus、PaddleOCR 等旧描述。
- [ ] 验证文档引用的关键路径均存在。
- [ ] 检查 `git diff --check` 和目标文件差异，确认未覆盖范围外代码修改。
- [ ] 运行与纯文档变更相称的静态验证；不为文档重写重复运行完整业务测试。

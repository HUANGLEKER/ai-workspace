# Sprint 18A Contract Gates 实现计划

> **面向 AI 代理的工作者：** 必需子技能：使用 superpowers:subagent-driven-development（推荐）或 superpowers:executing-plans 逐任务实现此计划。步骤使用复选框（`- [ ]`）语法来跟踪进度。

**目标：** 在 v2 平台化能力完成后，新增 OpenAPI/SDK 契约门禁，防止 Plugin、Webhook、SDK 入口在后续迭代中漂移。

**架构：** 以根目录 `openapi/ai-workspace.v1.yaml` 为稳定外部契约源，通过无依赖 Node 脚本校验关键路径、schema 与 SDK 生成脚本引用一致性。前端 `pnpm run openapi:check` 作为 CI web job 的第一道契约门禁。

**技术栈：** Node.js 22、pnpm、Vitest、GitHub Actions。

---

### 任务 1：OpenAPI 契约脚本入口

**文件：**
- 修改：`ai-workspace-web/src/api/__tests__/sdk.spec.ts`
- 创建：`scripts/check-openapi-contract.mjs`
- 修改：`ai-workspace-web/package.json`

- [x] **步骤 1：编写失败的测试**

```ts
it('提供 OpenAPI 契约校验入口', () => {
  const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf-8'))
  expect(pkg.scripts['openapi:check']).toBe('node ../scripts/check-openapi-contract.mjs')
})
```

- [x] **步骤 2：运行测试验证失败**

运行：`pnpm vitest run src/api/__tests__/sdk.spec.ts`

预期：FAIL，`openapi:check` 为 `undefined`。

- [x] **步骤 3：编写最少实现代码**

创建 `scripts/check-openapi-contract.mjs`，读取 OpenAPI spec 与 SDK 生成脚本，校验 Sprint 16 的 Plugin/Webhook 关键路径和 schema。

- [x] **步骤 4：运行测试验证通过**

运行：`pnpm vitest run src/api/__tests__/sdk.spec.ts`

预期：PASS。

### 任务 2：CI 与文档同步

**文件：**
- 修改：`.github/workflows/ci.yml`
- 修改：`README.md`
- 修改：`AGENTS.md`
- 修改：`CLAUDE.md`
- 修改：`ai-workspace-web/AGENTS.md`
- 修改：`ai-workspace-web/CLAUDE.md`

- [x] **步骤 1：接入 CI**

在 web job 的 `pnpm install --frozen-lockfile` 后运行 `pnpm run openapi:check`。

- [x] **步骤 2：同步文档**

在根文档与前端子项目文档中说明 OpenAPI 契约门禁。

- [x] **步骤 3：运行全量验证**

运行：

```bash
cd ai-workspace-web
pnpm run openapi:check
pnpm exec vue-tsc --noEmit
pnpm test
pnpm build
```

预期：全部通过。

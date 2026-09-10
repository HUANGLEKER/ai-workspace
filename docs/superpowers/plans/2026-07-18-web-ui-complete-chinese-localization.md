# Web 前端界面全面汉化实现计划


> 2026-09-10 核对：本计划的当前实现、已补齐事项和实际验证结果见 [文档待办执行记录](../../verification/2026-09-10-unfinished-tasks.md)。历史步骤的复选框保留原记录，不据此推断代码缺失或历史测试结果。

> **面向 AI 代理的工作者：** 必需子技能：使用 superpowers:subagent-driven-development（推荐）或 superpowers:executing-plans 逐任务实现此计划。步骤使用复选框（`- [ ]`）语法来跟踪进度。

**目标：** 将 AI Workspace Web 前端全部可控的用户可见文案统一为简体中文，并通过自动化扫描防止非白名单英文回流。

**架构：** 使用一个小型、无运行时依赖的中文文案与展示映射模块承载跨页面复用文案，各产品域保留自身业务文案。新增源文件扫描测试识别 Vue 模板和展示用 TypeScript 字符串中的英文，白名单只允许技术缩写、品牌、模型名、文件格式和诊断标识。

**技术栈：** Vue 3.5、TypeScript 5.7、Vitest 4、Vite 6、pnpm 11.5.0

---

## 文件结构与职责

- 创建 `ai-workspace-web/src/locales/zh-CN.ts`：全局动作、反馈、状态和技术术语的中文展示映射。
- 创建 `ai-workspace-web/src/locales/__tests__/user-visible-language.spec.ts`：扫描生产源文件中的用户可见英文并应用集中白名单。
- 修改 `ai-workspace-web/src/layout/navigation.ts`、`src/layout/components/*.vue`、`src/router/index.ts`：全局导航、页头、路由标题与壳层文案。
- 修改 `ai-workspace-web/src/components/ui/*.vue`、`src/components/ui/*.ts`：通用组件默认文案与可访问性标签。
- 修改 `ai-workspace-web/src/components/chat/*.vue`、`src/components/workflow/*.vue`、`src/components/RunTimeline.vue`：跨页面 Chat、RAG、Workflow 与运行状态文案。
- 修改 `ai-workspace-web/src/views/**` 与对应 `workspace.ts`：各产品域页面标题、按钮、字段、状态、提示和反馈。
- 修改受文案影响的现有 `__tests__/*.spec.ts`：断言新的中文界面契约。

## 任务 1：建立中文文案契约与英文回流测试

**文件：**
- 创建：`ai-workspace-web/src/locales/zh-CN.ts`
- 创建：`ai-workspace-web/src/locales/__tests__/user-visible-language.spec.ts`
- 修改：`ai-workspace-web/package.json`

- [ ] **步骤 1：编写失败的用户可见英文扫描测试**

测试递归读取 `src` 下生产 `.vue`、`.ts` 文件，抽取 Vue 文本节点、展示属性和常见反馈调用中的静态字符串；忽略 `__tests__`、声明文件、import、CSS 类名和注释。白名单使用精确 token：`API`、`RAG`、`Agent`、`Team`、`Workflow`、`Webhook`、`MCP`、`Token`、`Trace ID`、`Request ID`、`JSON`、`URL`、`HTTP`、`SSE`、`OAuth`、`USD`、模型名和文件扩展名。断言违规列表为空，并在失败消息中输出 `文件:行号:文案`。

```ts
expect(violations, violations.join('\n')).toEqual([])
```

- [ ] **步骤 2：运行测试并确认它因现存英文界面失败**

运行：`pnpm exec vitest run src/locales/__tests__/user-visible-language.spec.ts`

预期：FAIL，并列出导航、页面、按钮、占位符或状态中的英文；不得因扫描器自身异常失败。

- [ ] **步骤 3：创建共享中文展示映射**

导出只读对象和纯函数，禁止引入 Vue 或状态依赖：

```ts
export const zhCN = {
  actions: { create: '新建', edit: '编辑', delete: '删除', save: '保存', cancel: '取消', confirm: '确认', retry: '重试', search: '搜索' },
  feedback: { loading: '加载中', empty: '暂无数据', failed: '操作失败', success: '操作成功' },
  status: { PENDING: '等待中', PROCESSING: '处理中', RUNNING: '运行中', SUCCESS: '成功', DONE: '已完成', FAILED: '失败', CANCELLED: '已取消' },
} as const

export function localizeStatus(value: string): string {
  return zhCN.status[value as keyof typeof zhCN.status] ?? value
}
```

- [ ] **步骤 4：增加独立脚本入口并运行映射单元断言**

在 `package.json` 增加 `"test:language": "vitest run src/locales/__tests__/user-visible-language.spec.ts"`。在同一测试文件断言已知状态中文化、未知动态值原样保留。

运行：`pnpm exec vitest run src/locales/__tests__/user-visible-language.spec.ts -t "状态映射"`

预期：PASS。

- [ ] **步骤 5：提交基础契约**

```bash
git add ai-workspace-web/package.json ai-workspace-web/src/locales
git commit -m "test(web): 添加界面汉化覆盖检查"
```

## 任务 2：汉化全局壳层、登录与导航

**文件：**
- 修改：`ai-workspace-web/src/layout/navigation.ts`
- 修改：`ai-workspace-web/src/layout/index.vue`
- 修改：`ai-workspace-web/src/layout/components/ProductRail.vue`
- 修改：`ai-workspace-web/src/layout/components/DomainNav.vue`
- 修改：`ai-workspace-web/src/layout/components/GlobalHeader.vue`
- 修改：`ai-workspace-web/src/layout/components/Header.vue`
- 修改：`ai-workspace-web/src/layout/components/Sidebar.vue`
- 修改：`ai-workspace-web/src/layout/components/ContextPanel.vue`
- 修改：`ai-workspace-web/src/layout/components/ForcePasswordChange.vue`
- 修改：`ai-workspace-web/src/views/login/index.vue`
- 修改：`ai-workspace-web/src/router/index.ts`
- 测试：`ai-workspace-web/src/layout/__tests__/navigation.spec.ts`
- 测试：`ai-workspace-web/src/layout/components/__tests__/WorkspaceShell.spec.ts`
- 测试：`ai-workspace-web/src/router/__tests__/router.spec.ts`

- [ ] **步骤 1：先把导航与壳层测试断言改为中文**

覆盖产品域名称、域内入口、页面标题、展开/收起、主题、退出登录、个人中心、强制改密、密码字段、确认和取消等文案。

- [ ] **步骤 2：运行目标测试确认失败**

运行：`pnpm exec vitest run src/layout/__tests__/navigation.spec.ts src/layout/components/__tests__/WorkspaceShell.spec.ts src/router/__tests__/router.spec.ts`

预期：FAIL，差异为旧英文与预期中文。

- [ ] **步骤 3：最小化修改壳层展示文案**

统一采用“首页”“对话”“知识库”“记忆”“Agent 智能体”“Workflow 工作流”“评测”“扩展”“可观测性”“系统管理”；保持路由 `name`、`path`、权限和产品域 key 不变。将 `aria-label`、Tooltip、菜单和页面元标题一并汉化。

- [ ] **步骤 4：运行壳层测试和语言扫描**

运行：`pnpm exec vitest run src/layout src/router src/locales/__tests__/user-visible-language.spec.ts`

预期：壳层与路由测试 PASS；语言扫描的剩余项只来自尚未执行的后续产品域。

- [ ] **步骤 5：提交壳层汉化**

```bash
git add ai-workspace-web/src/layout ai-workspace-web/src/router ai-workspace-web/src/views/login
git commit -m "feat(web): 汉化全局壳层与导航"
```

## 任务 3：汉化通用 UI 组件默认文案

**文件：**
- 修改：`ai-workspace-web/src/components/ui/AppConfirm.vue`
- 修改：`ai-workspace-web/src/components/ui/AppDialog.vue`
- 修改：`ai-workspace-web/src/components/ui/AppEmpty.vue`
- 修改：`ai-workspace-web/src/components/ui/AppLoading.vue`
- 修改：`ai-workspace-web/src/components/ui/AppPagination.vue`
- 修改：`ai-workspace-web/src/components/ui/AppSearch.vue`
- 修改：`ai-workspace-web/src/components/ui/AppSelect.vue`
- 修改：`ai-workspace-web/src/components/ui/AppMultiSelect.vue`
- 修改：`ai-workspace-web/src/components/ui/AppTable.vue`
- 修改：`ai-workspace-web/src/components/ui/AppUpload.vue`
- 修改：`ai-workspace-web/src/components/ui/AppSliderCaptcha.vue`
- 修改：`ai-workspace-web/src/components/ui/AppToaster.vue`
- 修改：`ai-workspace-web/src/components/ui/confirm.ts`
- 修改：其他被扫描器识别的 `ai-workspace-web/src/components/ui/*.vue`
- 测试：`ai-workspace-web/src/components/ui/__tests__/workspacePrimitives.spec.ts`
- 测试：`ai-workspace-web/src/components/ui/__tests__/display.spec.ts`

- [ ] **步骤 1：新增通用组件中文默认值测试**

断言默认确认/取消、暂无数据、加载中、搜索、请选择、清除、上一页、下一页、上传、验证码及关闭通知等文本和 `aria-label`。

- [ ] **步骤 2：运行通用组件测试确认失败**

运行：`pnpm exec vitest run src/components/ui/__tests__`

预期：FAIL，指出英文默认值。

- [ ] **步骤 3：将默认文案替换为共享中文文案或精确中文常量**

保留现有 props 覆盖能力和事件契约。分页数字、文件扩展名、JSON、Trace ID、USD 等白名单内容保持原样。

- [ ] **步骤 4：运行通用组件测试**

运行：`pnpm exec vitest run src/components/ui/__tests__ src/locales/__tests__/user-visible-language.spec.ts`

预期：组件测试 PASS；扫描不再报告通用 UI 组件。

- [ ] **步骤 5：提交通用组件汉化**

```bash
git add ai-workspace-web/src/components/ui
git commit -m "feat(web): 汉化通用界面组件"
```

## 任务 4：汉化 Chat、RAG、Knowledge 与 Memory

**文件：**
- 修改：`ai-workspace-web/src/views/chat/index.vue`
- 修改：`ai-workspace-web/src/views/knowledge/base/index.vue`
- 修改：`ai-workspace-web/src/views/knowledge/document/index.vue`
- 修改：`ai-workspace-web/src/views/knowledge/rag/index.vue`
- 修改：`ai-workspace-web/src/views/knowledge/workspace.ts`
- 修改：`ai-workspace-web/src/views/memory/index.vue`
- 修改：`ai-workspace-web/src/views/memory/workspace.ts`
- 修改：`ai-workspace-web/src/components/chat/*.vue`
- 修改：`ai-workspace-web/src/components/chat/workspace.ts`
- 测试：`ai-workspace-web/src/components/chat/__tests__/*.spec.ts`
- 测试：`ai-workspace-web/src/views/knowledge/__tests__/*.spec.ts`
- 测试：`ai-workspace-web/src/views/memory/__tests__/*.spec.ts`

- [ ] **步骤 1：将现有页面契约测试更新为中文并补充深层状态断言**

覆盖新建对话、会话搜索、提示词选择、发送/停止、联网搜索、使用记忆、引用来源、文档上传、索引状态、知识库空状态、记忆状态及删除确认。

- [ ] **步骤 2：运行目标测试确认失败**

运行：`pnpm exec vitest run src/components/chat src/views/knowledge src/views/memory`

预期：FAIL，失败项为旧英文展示。

- [ ] **步骤 3：汉化页面、组件及已知状态映射**

保留 Chat、RAG、Agent、Token 等术语；将 Source、Thinking、New chat、Stop、Upload、Indexing、Active 等展示文本翻译为对应中文。服务端自由文本错误以“操作失败：”作为中文上下文，原始诊断内容保留。

- [ ] **步骤 4：运行产品域测试与扫描**

运行：`pnpm exec vitest run src/components/chat src/views/knowledge src/views/memory src/locales/__tests__/user-visible-language.spec.ts`

预期：目标测试 PASS；扫描不再报告上述目录。

- [ ] **步骤 5：提交对话与知识域汉化**

```bash
git add ai-workspace-web/src/components/chat ai-workspace-web/src/views/chat ai-workspace-web/src/views/knowledge ai-workspace-web/src/views/memory
git commit -m "feat(web): 汉化对话知识库与记忆界面"
```

## 任务 5：汉化 Agent、Team、Workflow 与 Evaluation

**文件：**
- 修改：`ai-workspace-web/src/views/agent/index.vue`
- 修改：`ai-workspace-web/src/views/agent/workspace.ts`
- 修改：`ai-workspace-web/src/views/workflow/index.vue`
- 修改：`ai-workspace-web/src/views/workflow/workspace.ts`
- 修改：`ai-workspace-web/src/components/workflow/WorkflowCanvas.vue`
- 修改：`ai-workspace-web/src/components/workflow/ApprovalCard.vue`
- 修改：`ai-workspace-web/src/components/RunTimeline.vue`
- 修改：`ai-workspace-web/src/views/evaluation/DatasetList.vue`
- 修改：`ai-workspace-web/src/views/evaluation/ExperimentList.vue`
- 修改：`ai-workspace-web/src/views/evaluation/ExperimentReport.vue`
- 修改：`ai-workspace-web/src/views/evaluation/workspace.ts`
- 测试：`ai-workspace-web/src/views/agent/__tests__/*.spec.ts`
- 测试：`ai-workspace-web/src/views/workflow/__tests__/*.spec.ts`
- 测试：`ai-workspace-web/src/views/evaluation/__tests__/*.spec.ts`

- [ ] **步骤 1：补充中文页面、节点、运行、审批和评测状态测试**

覆盖创建/编辑 Agent 与 Team、角色和工具选择、Workflow 节点、运行/停止、等待审批、批准/拒绝、数据集、实验、指标和报告。

- [ ] **步骤 2：运行目标测试确认失败**

运行：`pnpm exec vitest run src/views/agent src/views/workflow src/views/evaluation`

预期：FAIL，失败项为旧英文文案或未本地化状态。

- [ ] **步骤 3：汉化产品域文案并复用状态映射**

内部节点类型、运行枚举和 API 参数保持不变；界面显示“规划节点”“工具节点”“等待审批”“已批准”“已拒绝”“评测数据集”“实验报告”等中文。

- [ ] **步骤 4：运行目标测试与语言扫描**

运行：`pnpm exec vitest run src/views/agent src/views/workflow src/views/evaluation src/locales/__tests__/user-visible-language.spec.ts`

预期：目标测试 PASS；扫描不再报告这些产品域。

- [ ] **步骤 5：提交智能体、工作流和评测汉化**

```bash
git add ai-workspace-web/src/views/agent ai-workspace-web/src/views/workflow ai-workspace-web/src/views/evaluation ai-workspace-web/src/components/workflow ai-workspace-web/src/components/RunTimeline.vue
git commit -m "feat(web): 汉化智能体工作流与评测界面"
```

## 任务 6：汉化扩展、资源与文件页面

**文件：**
- 修改：`ai-workspace-web/src/views/prompt/index.vue`
- 修改：`ai-workspace-web/src/views/tool/index.vue`
- 修改：`ai-workspace-web/src/views/plugin/index.vue`
- 修改：`ai-workspace-web/src/views/mcp/index.vue`
- 修改：`ai-workspace-web/src/views/webhook/index.vue`
- 修改：`ai-workspace-web/src/views/extensions/workspace.ts`
- 修改：`ai-workspace-web/src/views/file/index.vue`
- 修改：`ai-workspace-web/src/views/file/workspace.ts`
- 测试：`ai-workspace-web/src/views/extensions/__tests__/*.spec.ts`
- 测试：`ai-workspace-web/src/views/file/__tests__/*.spec.ts`
- 测试：`ai-workspace-web/src/api/__tests__/plugin.spec.ts`
- 测试：`ai-workspace-web/src/api/__tests__/webhook.spec.ts`

- [ ] **步骤 1：更新资源页面测试的用户可见断言**

覆盖 Prompt、Tool、Plugin、MCP、Webhook 的列表、详情、启停、连接测试、密钥不可回显提示，以及文件上传、预览、下载和删除。

- [ ] **步骤 2：运行测试确认失败**

运行：`pnpm exec vitest run src/views/extensions src/views/file src/api/__tests__/plugin.spec.ts src/api/__tests__/webhook.spec.ts`

预期：FAIL，接口字段断言保持不变，只有展示文案断言变化。

- [ ] **步骤 3：汉化资源与文件页面**

保留 Prompt、Tool、Plugin、MCP、Webhook 等术语，并在标题或说明中补充“提示词”“工具”“插件”“服务”“回调”等中文语义。不得把 Secret、URL、HTTP method 或 schema 字段翻译为请求值。

- [ ] **步骤 4：运行目标测试与语言扫描**

运行：`pnpm exec vitest run src/views/extensions src/views/file src/api/__tests__/plugin.spec.ts src/api/__tests__/webhook.spec.ts src/locales/__tests__/user-visible-language.spec.ts`

预期：目标测试 PASS；扫描不再报告这些页面。

- [ ] **步骤 5：提交资源页面汉化**

```bash
git add ai-workspace-web/src/views/prompt ai-workspace-web/src/views/tool ai-workspace-web/src/views/plugin ai-workspace-web/src/views/mcp ai-workspace-web/src/views/webhook ai-workspace-web/src/views/extensions ai-workspace-web/src/views/file
git commit -m "feat(web): 汉化扩展资源与文件界面"
```

## 任务 7：汉化 Dashboard、Observability、System 与 Profile

**文件：**
- 修改：`ai-workspace-web/src/views/dashboard/index.vue`
- 修改：`ai-workspace-web/src/views/dashboard/dashboard.ts`
- 修改：`ai-workspace-web/src/views/monitor/index.vue`
- 修改：`ai-workspace-web/src/views/monitor/UsageBar.vue`
- 修改：`ai-workspace-web/src/views/observability/index.vue`
- 修改：`ai-workspace-web/src/views/observability/workspace.ts`
- 修改：`ai-workspace-web/src/views/system/user/index.vue`
- 修改：`ai-workspace-web/src/views/system/model/index.vue`
- 修改：`ai-workspace-web/src/views/system/job/index.vue`
- 修改：`ai-workspace-web/src/views/system/workspace.ts`
- 修改：`ai-workspace-web/src/views/profile/index.vue`
- 修改：`ai-workspace-web/src/views/profile/workspace.ts`
- 测试：上述目录现有 `__tests__/*.spec.ts`

- [ ] **步骤 1：补充中文运营、系统和个人设置契约测试**

覆盖统计卡、趋势与活动、服务健康、Token 与费用、模型配置、用户与任务状态、个人资料、密码、主题和偏好反馈。

- [ ] **步骤 2：运行目标测试确认失败**

运行：`pnpm exec vitest run src/views/dashboard src/views/observability src/views/system src/views/profile`

预期：FAIL，失败项为旧英文展示或默认区域格式。

- [ ] **步骤 3：汉化页面并统一区域格式**

日期、时间和数字使用显式 `zh-CN`；保留 USD、Token、API、Trace ID、模型名等白名单术语。服务健康状态显示为“正常”“异常”“不可用”，内部状态值不变。

- [ ] **步骤 4：运行目标测试与语言扫描**

运行：`pnpm exec vitest run src/views/dashboard src/views/observability src/views/system src/views/profile src/locales/__tests__/user-visible-language.spec.ts`

预期：所有目标测试 PASS，语言扫描最终 PASS 且违规列表为空。

- [ ] **步骤 5：提交运营与系统页面汉化**

```bash
git add ai-workspace-web/src/views/dashboard ai-workspace-web/src/views/monitor ai-workspace-web/src/views/observability ai-workspace-web/src/views/system ai-workspace-web/src/views/profile
git commit -m "feat(web): 汉化运营系统与个人界面"
```

## 任务 8：全量自动化验证与真实浏览器验收

**文件：**
- 修改：仅修复本任务验证发现的本次汉化缺陷

- [ ] **步骤 1：执行最终语言扫描与全文复核**

运行：`pnpm run test:language`

运行：`rg -n '>[[:space:]]*[A-Za-z][^<{]*<|(?:placeholder|title|aria-label|alt)="[A-Za-z]' src --glob '*.vue'`

预期：语言测试 PASS；人工复核 `rg` 结果均属于白名单或非展示内容。

- [ ] **步骤 2：执行 Web 全量验证**

在 `ai-workspace-web` 目录运行：

```bash
pnpm run openapi:check
pnpm exec vue-tsc --noEmit
pnpm test
pnpm build
```

预期：四条命令均以退出码 0 完成；测试报告无失败，Vite 生产构建成功。

- [ ] **步骤 3：启动开发服务器并逐页进行桌面浏览器验收**

运行：`pnpm dev --host 127.0.0.1`

使用真实浏览器遍历路由配置中的全部可访问页面，检查导航、页面标题、按钮、字段、空状态、加载、错误、弹窗、下拉、Tooltip、Toast、创建、编辑、删除、运行、停止、取消和重试。记录每条受后端动态数据限制而无法触发的状态，不得视为已验收。

- [ ] **步骤 4：执行响应式、暗色主题和可访问性验收**

分别在桌面宽度、移动端宽度、亮色和暗色主题检查页面；仅用键盘操作主导航、对话框与核心表单，确认焦点可见且 `aria-label` 为中文。发现问题后先增加或更新失败测试，再做最小修复并重新运行相关测试。

- [ ] **步骤 5：检查差异与工作区**

运行：`git diff --check`

运行：`git status --short`

运行：`git diff --name-only HEAD~7..HEAD`

预期：无空白错误；只有规格、计划、Web 汉化实现与相关测试；不存在 `.env`、密钥、日志或无关文件。

- [ ] **步骤 6：提交验收中发现的必要修正**

```bash
git add ai-workspace-web
git commit -m "fix(web): 完善界面汉化覆盖"
```

如果没有额外修正，则不创建空提交。

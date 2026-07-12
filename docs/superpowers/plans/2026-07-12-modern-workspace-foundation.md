# 现代工作台基础与全局壳层实现计划

> **面向 AI 代理的工作者：** 必需子技能：使用 superpowers:subagent-driven-development（推荐）或 superpowers:executing-plans 逐任务实现此计划。步骤使用复选框（`- [ ]`）语法来跟踪进度。

**目标：** 建立全站统一的现代设计令牌、产品域导航、响应式 Workspace Shell、上下文面板与标准页面骨架，为后续逐域页面迁移提供稳定基础。

**架构：** `navigation.ts` 负责产品域与子入口的纯数据契约，`useWorkspacePreferences` 负责本地 UI 偏好，`WorkspaceShell` 组合 Product Rail、Global Header、Domain Nav 和主内容区。布局组件不持有业务数据，页面继续通过 Router 与 Pinia 获取状态；现有路由和权限语义保持不变。

**技术栈：** Vue 3.5、TypeScript、Vue Router、Pinia、Tailwind CSS 4、Radix Vue、Lucide、Vitest、happy-dom。

---

## 文件结构

- 修改 `ai-workspace-web/src/styles/design.ts`：定义现代 Workspace 的尺寸、密度和响应式契约。
- 修改 `ai-workspace-web/src/styles/global.css`：集中维护亮暗主题令牌、表面层级和通用工作台样式。
- 修改 `ai-workspace-web/src/styles/__tests__/design.spec.ts`：锁定令牌语义与壳层尺寸。
- 修改 `ai-workspace-web/src/layout/navigation.ts`：将导航从分组菜单重构为产品域模型，保留权限过滤与激活判断。
- 修改 `ai-workspace-web/src/layout/__tests__/navigation.spec.ts`：覆盖域顺序、管理员过滤、子入口和激活路由。
- 创建 `ai-workspace-web/src/layout/useWorkspacePreferences.ts`：持久化 Rail、Context Panel 和密度偏好。
- 创建 `ai-workspace-web/src/layout/__tests__/workspacePreferences.spec.ts`：覆盖默认值、恢复、更新和损坏数据降级。
- 创建 `ai-workspace-web/src/layout/components/ProductRail.vue`：桌面产品 Rail 与移动抽屉导航。
- 创建 `ai-workspace-web/src/layout/components/GlobalHeader.vue`：全局搜索入口、服务状态、页面操作插槽与移动导航按钮。
- 创建 `ai-workspace-web/src/layout/components/DomainNav.vue`：当前产品域的二级导航。
- 创建 `ai-workspace-web/src/layout/components/ContextPanel.vue`：支持 overlay、drawer、pinned 和焦点恢复的上下文容器。
- 创建 `ai-workspace-web/src/layout/components/__tests__/ContextPanel.spec.ts`：覆盖关闭语义、Escape 与模式类名。
- 修改 `ai-workspace-web/src/layout/index.vue`：组合新 Workspace Shell 并移除旧 Sidebar/Header 壳层。
- 修改 `ai-workspace-web/src/router/index.ts`：为路由补充 `domain` 元数据，保持现有路径和守卫。
- 修改 `ai-workspace-web/src/components/ui/PageShell.vue`：支持标准页、分栏页和沉浸页密度。
- 修改 `ai-workspace-web/src/components/ui/PageHeader.vue`：支持 eyebrow、紧凑模式与响应式操作区。
- 创建 `ai-workspace-web/src/components/ui/ContentSection.vue`：标准内容分区。
- 创建 `ai-workspace-web/src/components/ui/StatStrip.vue`：紧凑指标摘要容器。
- 创建 `ai-workspace-web/src/components/ui/SplitWorkspace.vue`：主区/详情区响应式分栏。
- 创建 `ai-workspace-web/src/components/ui/MobileActionBar.vue`：移动端底部安全区操作容器。
- 修改 `ai-workspace-web/src/components/ui/index.ts`：导出新增 UI 原语。
- 创建 `ai-workspace-web/src/components/ui/__tests__/workspacePrimitives.spec.ts`：验证新增原语的公开接口和关键结构。
- 修改 `README.md`、`CLAUDE.md`、`AGENTS.md`、`ai-workspace-web/README.md`（如存在）、`ai-workspace-web/CLAUDE.md`、`ai-workspace-web/AGENTS.md`：同步现代 Workspace 组件与导航约定。

### 任务 1：扩展现代设计令牌

**文件：**
- 修改：`ai-workspace-web/src/styles/design.ts`
- 修改：`ai-workspace-web/src/styles/global.css`
- 测试：`ai-workspace-web/src/styles/__tests__/design.spec.ts`

- [ ] **步骤 1：编写失败的令牌契约测试**

```ts
import { appShell, designTokens, pageWidths, workspaceDensity } from '../design'

expect(designTokens.canvas).toBe('var(--c-canvas)')
expect(designTokens.surfaceRaised).toBe('var(--surface-raised)')
expect(pageWidths.reading).toBe('max-w-[960px]')
expect(appShell.rail.desktop).toBe('w-[76px]')
expect(appShell.contextPanel.desktop).toBe('w-[380px]')
expect(workspaceDensity.comfortable).toBe('gap-6')
```

- [ ] **步骤 2：运行测试并确认新导出不存在**

运行：`cd ai-workspace-web && pnpm test -- src/styles/__tests__/design.spec.ts`

预期：FAIL，提示 `workspaceDensity`、`canvas`、`rail` 或 `contextPanel` 不存在。

- [ ] **步骤 3：实现最小 TypeScript 令牌契约**

```ts
export const designTokens = {
  canvas: 'var(--c-canvas)',
  surface: 'var(--surface-base)',
  surfaceRaised: 'var(--surface-raised)',
  surfaceSunken: 'var(--surface-sunken)',
  focusRing: 'var(--focus-ring)',
  motionReduce: '(prefers-reduced-motion: reduce)'
} as const

export const pageWidths = {
  reading: 'max-w-[960px]',
  content: 'max-w-[1180px]',
  wide: 'max-w-[1600px]',
  full: 'max-w-none'
} as const

export const appShell = {
  rail: { desktop: 'w-[76px]', compact: 'w-[60px]' },
  topbar: 'h-[72px]',
  contextPanel: { desktop: 'w-[380px]', wide: 'w-[420px]' }
} as const

export const workspaceDensity = {
  compact: 'gap-3',
  comfortable: 'gap-6'
} as const
```

- [ ] **步骤 4：更新 CSS 主题令牌**

在 `:root` 与 `.dark` 中补充 `--surface-overlay`、`--rail-surface`、`--header-surface`、`--shadow-rail`、`--motion-fast: 160ms`、`--motion-standard: 220ms`，并通过 `@theme` 注册语义工具类。保留现有 `--c-*` 名称，避免业务页立即失效。

- [ ] **步骤 5：运行令牌测试和类型检查**

运行：`cd ai-workspace-web && pnpm test -- src/styles/__tests__/design.spec.ts && pnpm exec vue-tsc --noEmit`

预期：设计测试全部 PASS，TypeScript 退出码 0。

- [ ] **步骤 6：提交令牌变更**

```bash
git add ai-workspace-web/src/styles/design.ts ai-workspace-web/src/styles/global.css ai-workspace-web/src/styles/__tests__/design.spec.ts
git commit -m "feat(web): 扩展现代工作台设计令牌"
```

### 任务 2：将导航重构为产品域契约

**文件：**
- 修改：`ai-workspace-web/src/layout/navigation.ts`
- 修改：`ai-workspace-web/src/layout/__tests__/navigation.spec.ts`
- 修改：`ai-workspace-web/src/router/index.ts`

- [ ] **步骤 1：编写失败的产品域测试**

```ts
import { getActiveDomain, getVisibleDomains, navDomains } from '../navigation'

expect(navDomains.map((domain) => domain.id)).toEqual([
  'home', 'chat', 'knowledge', 'memory', 'agent', 'workflow',
  'evaluation', 'extensions', 'observability', 'system'
])
expect(getVisibleDomains(false).some((domain) => domain.id === 'system')).toBe(false)
expect(getVisibleDomains(true).find((domain) => domain.id === 'system')?.items)
  .toEqual(expect.arrayContaining([expect.objectContaining({ path: '/system/user' })]))
expect(getActiveDomain('/knowledge/document')?.id).toBe('knowledge')
```

- [ ] **步骤 2：运行测试并确认旧导航模型失败**

运行：`cd ai-workspace-web && pnpm test -- src/layout/__tests__/navigation.spec.ts`

预期：FAIL，提示 `navDomains`、`getVisibleDomains` 或 `getActiveDomain` 未导出。

- [ ] **步骤 3：实现产品域类型与纯函数**

```ts
export type DomainId =
  | 'home' | 'chat' | 'knowledge' | 'memory' | 'agent'
  | 'workflow' | 'evaluation' | 'extensions' | 'observability' | 'system'

export interface NavDomain {
  id: DomainId
  title: string
  path: string
  icon: Component
  admin?: boolean
  items: NavItem[]
}

export const getVisibleDomains = (isAdmin: boolean) =>
  navDomains.filter((domain) => !domain.admin || isAdmin)

export const getActiveDomain = (path: string) =>
  navDomains.find((domain) => domain.items.some((item) => isNavItemActive(path, item.path)))
```

域项目必须覆盖现有全部路径；`extensions` 包含 File、Tool、Plugin、Webhook、MCP，`observability` 包含 Observability 与管理员可见的 Monitor，`system` 仅包含管理员路由。

- [ ] **步骤 4：给现有路由添加 `domain` 元数据**

```ts
meta: { title: '知识库', domain: 'knowledge' }
```

为所有认证后子路由填写与 `DomainId` 一致的值，不改变 path、name、component、`requiresAdmin` 和 `fullPage`。

- [ ] **步骤 5：运行导航测试与 OpenAPI 检查**

运行：`cd ai-workspace-web && pnpm test -- src/layout/__tests__/navigation.spec.ts && pnpm run openapi:check`

预期：导航测试 PASS；OpenAPI contract check passed。

- [ ] **步骤 6：提交导航契约**

```bash
git add ai-workspace-web/src/layout/navigation.ts ai-workspace-web/src/layout/__tests__/navigation.spec.ts ai-workspace-web/src/router/index.ts
git commit -m "refactor(web): 统一产品域导航契约"
```

### 任务 3：实现 Workspace 偏好持久化

**文件：**
- 创建：`ai-workspace-web/src/layout/useWorkspacePreferences.ts`
- 创建：`ai-workspace-web/src/layout/__tests__/workspacePreferences.spec.ts`

- [ ] **步骤 1：编写失败的偏好测试**

```ts
import { createWorkspacePreferences } from '../useWorkspacePreferences'

const storage = new Map<string, string>()
const adapter = {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => storage.set(key, value)
}
const preferences = createWorkspacePreferences(adapter)
expect(preferences.read()).toEqual({ railCollapsed: false, contextPinned: false, density: 'comfortable' })
preferences.write({ railCollapsed: true })
expect(createWorkspacePreferences(adapter).read().railCollapsed).toBe(true)
```

另加一条损坏 JSON 测试，期望回退默认值而不抛异常。

- [ ] **步骤 2：运行测试并确认模块不存在**

运行：`cd ai-workspace-web && pnpm test -- src/layout/__tests__/workspacePreferences.spec.ts`

预期：FAIL，提示无法解析 `useWorkspacePreferences`。

- [ ] **步骤 3：实现存储适配器与组合式函数**

```ts
export interface WorkspacePreferences {
  railCollapsed: boolean
  contextPinned: boolean
  density: 'compact' | 'comfortable'
}

const defaults: WorkspacePreferences = {
  railCollapsed: false,
  contextPinned: false,
  density: 'comfortable'
}

export const createWorkspacePreferences = (storage: Pick<Storage, 'getItem' | 'setItem'>) => ({
  read(): WorkspacePreferences {
    try {
      const value = JSON.parse(storage.getItem('ai-workspace:layout') ?? '{}')
      return {
        railCollapsed: typeof value.railCollapsed === 'boolean' ? value.railCollapsed : defaults.railCollapsed,
        contextPinned: typeof value.contextPinned === 'boolean' ? value.contextPinned : defaults.contextPinned,
        density: value.density === 'compact' ? 'compact' : 'comfortable'
      }
    } catch {
      return { ...defaults }
    }
  },
  write(patch: Partial<WorkspacePreferences>): WorkspacePreferences {
    const next = { ...this.read(), ...patch }
    storage.setItem('ai-workspace:layout', JSON.stringify(next))
    return next
  }
})
```

`useWorkspacePreferences()` 使用 `window.localStorage` 和 Vue `ref` 暴露 `preferences`、`setRailCollapsed`、`setContextPinned`、`setDensity`。

- [ ] **步骤 4：运行偏好测试与类型检查**

运行：`cd ai-workspace-web && pnpm test -- src/layout/__tests__/workspacePreferences.spec.ts && pnpm exec vue-tsc --noEmit`

预期：偏好测试 PASS，TypeScript 退出码 0。

- [ ] **步骤 5：提交偏好模块**

```bash
git add ai-workspace-web/src/layout/useWorkspacePreferences.ts ai-workspace-web/src/layout/__tests__/workspacePreferences.spec.ts
git commit -m "feat(web): 持久化工作台布局偏好"
```

### 任务 4：构建 Product Rail、Global Header 与 Domain Nav

**文件：**
- 创建：`ai-workspace-web/src/layout/components/ProductRail.vue`
- 创建：`ai-workspace-web/src/layout/components/GlobalHeader.vue`
- 创建：`ai-workspace-web/src/layout/components/DomainNav.vue`
- 修改：`ai-workspace-web/src/layout/index.vue`

- [ ] **步骤 1：扩展导航测试锁定可访问标签**

在 `navigation.spec.ts` 断言每个可见域都有非空 `title`、主 `path` 和 `items`，且管理员域不会泄露给普通用户。

- [ ] **步骤 2：运行扩展后的导航测试**

运行：`cd ai-workspace-web && pnpm test -- src/layout/__tests__/navigation.spec.ts`

预期：若任何域缺少字段则 FAIL；补齐任务 2 模型后 PASS。

- [ ] **步骤 3：实现三个专注布局组件**

`ProductRail.vue` 接口：

```ts
defineProps<{ collapsed: boolean; mobileOpen: boolean }>()
defineEmits<{ toggle: []; closeMobile: [] }>()
```

它从 auth store 读取 `isAdmin`，通过 `getVisibleDomains` 渲染 RouterLink，并为当前域设置 `aria-current="page"`。

`GlobalHeader.vue` 接口：

```ts
defineProps<{ title: string; serviceHealthy?: boolean }>()
defineEmits<{ toggleNav: []; openCommand: [] }>()
```

必须包含移动导航按钮、命令入口（显示 `Ctrl K`）、服务状态和 `actions` 插槽；Profile 与退出沿用现有 Header 行为，不复制鉴权逻辑。

`DomainNav.vue` 接口：

```ts
defineProps<{ domain: NavDomain | undefined }>()
```

仅当域含两个及以上可见子入口时渲染，使用 RouterLink 和 `isNavItemActive`。

- [ ] **步骤 4：用新组件改写布局壳层**

`layout/index.vue` 组合：Product Rail → Global Header → Domain Nav → Router View。保留 `ForcePasswordChange`、路由切换关闭移动抽屉和现有 `fullPage` 滚动差异；Rail 折叠状态来自任务 3。

- [ ] **步骤 5：运行导航测试、类型检查与生产构建**

运行：`cd ai-workspace-web && pnpm test -- src/layout/__tests__/navigation.spec.ts && pnpm exec vue-tsc --noEmit && pnpm build`

预期：测试 PASS，TypeScript 退出码 0，Vite build 成功。

- [ ] **步骤 6：提交全局壳层**

```bash
git add ai-workspace-web/src/layout ai-workspace-web/src/router/index.ts
git commit -m "feat(web): 重构现代工作台全局壳层"
```

### 任务 5：实现 Context Panel

**文件：**
- 创建：`ai-workspace-web/src/layout/components/ContextPanel.vue`
- 创建：`ai-workspace-web/src/layout/components/__tests__/ContextPanel.spec.ts`

- [ ] **步骤 1：编写失败的 Context Panel 测试**

```ts
const wrapper = mount(ContextPanel, {
  props: { open: true, title: '检索策略', mode: 'overlay' },
  slots: { default: '<button>面板内容</button>' }
})
expect(wrapper.get('[role="dialog"]').attributes('aria-label')).toBe('检索策略')
await wrapper.trigger('keydown', { key: 'Escape' })
expect(wrapper.emitted('close')).toHaveLength(1)
```

另测 `open: false` 不渲染 dialog，`mode: 'pinned'` 使用 `role="complementary"`。

- [ ] **步骤 2：运行测试并确认组件不存在**

运行：`cd ai-workspace-web && pnpm test -- src/layout/components/__tests__/ContextPanel.spec.ts`

预期：FAIL，提示无法解析 `ContextPanel.vue`。

- [ ] **步骤 3：实现可访问上下文面板**

```ts
withDefaults(defineProps<{
  open: boolean
  title: string
  mode?: 'overlay' | 'pinned' | 'drawer'
}>(), { mode: 'overlay' })
defineEmits<{ close: []; pinChange: [value: boolean] }>()
```

Overlay/drawer 使用遮罩、`aria-modal="true"` 和关闭按钮；pinned 使用 complementary。打开时保存 `document.activeElement`，关闭后恢复焦点；Escape 触发 `close`。使用 `Teleport to="body"` 的模式必须在测试中通过 `attachTo` 验证。

- [ ] **步骤 4：运行组件测试和类型检查**

运行：`cd ai-workspace-web && pnpm test -- src/layout/components/__tests__/ContextPanel.spec.ts && pnpm exec vue-tsc --noEmit`

预期：Context Panel 测试 PASS，TypeScript 退出码 0。

- [ ] **步骤 5：提交 Context Panel**

```bash
git add ai-workspace-web/src/layout/components/ContextPanel.vue ai-workspace-web/src/layout/components/__tests__/ContextPanel.spec.ts
git commit -m "feat(web): 添加响应式上下文面板"
```

### 任务 6：升级标准页面与工作区原语

**文件：**
- 修改：`ai-workspace-web/src/components/ui/PageShell.vue`
- 修改：`ai-workspace-web/src/components/ui/PageHeader.vue`
- 创建：`ai-workspace-web/src/components/ui/ContentSection.vue`
- 创建：`ai-workspace-web/src/components/ui/StatStrip.vue`
- 创建：`ai-workspace-web/src/components/ui/SplitWorkspace.vue`
- 创建：`ai-workspace-web/src/components/ui/MobileActionBar.vue`
- 修改：`ai-workspace-web/src/components/ui/index.ts`
- 创建：`ai-workspace-web/src/components/ui/__tests__/workspacePrimitives.spec.ts`

- [ ] **步骤 1：编写失败的原语公开接口测试**

```ts
import { mount } from '@vue/test-utils'
import ContentSection from '../ContentSection.vue'
import SplitWorkspace from '../SplitWorkspace.vue'

expect(mount(ContentSection, { props: { title: '最近任务' } }).text()).toContain('最近任务')
expect(mount(SplitWorkspace, {
  props: { asideOpen: true },
  slots: { default: 'main', aside: 'aside' }
}).text()).toContain('aside')
```

同时从 `../index` 导入六个新增/升级组件，确保统一出口完整。

- [ ] **步骤 2：运行测试并确认组件缺失**

运行：`cd ai-workspace-web && pnpm test -- src/components/ui/__tests__/workspacePrimitives.spec.ts`

预期：FAIL，提示新增组件不存在或未导出。

- [ ] **步骤 3：实现最小页面原语**

- `PageShell` 新增 `variant?: 'standard' | 'split' | 'immersive'` 和 `density?: 'compact' | 'comfortable'`。
- `PageHeader` 新增 `eyebrow?: string`、`compact?: boolean`，操作区在窄屏可换行。
- `ContentSection` 接受 `title`、`description` 与 `actions/default` 插槽。
- `StatStrip` 仅负责响应式指标网格，不复制 MetricCard。
- `SplitWorkspace` 接受 `asideOpen` 与 `asideWidth?: 'sm' | 'md' | 'lg'`。
- `MobileActionBar` 使用 `env(safe-area-inset-bottom)`，仅在 `< 768px` 固定显示。

- [ ] **步骤 4：更新统一出口**

```ts
export { default as ContentSection } from './ContentSection.vue'
export { default as StatStrip } from './StatStrip.vue'
export { default as SplitWorkspace } from './SplitWorkspace.vue'
export { default as MobileActionBar } from './MobileActionBar.vue'
```

- [ ] **步骤 5：运行 UI 测试与完整前端验证**

运行：`cd ai-workspace-web && pnpm test -- src/components/ui/__tests__/workspacePrimitives.spec.ts && pnpm run openapi:check && pnpm exec vue-tsc --noEmit && pnpm test && pnpm build`

预期：OpenAPI 检查通过，全部 Vitest PASS，TypeScript 退出码 0，生产构建成功。

- [ ] **步骤 6：提交页面原语**

```bash
git add ai-workspace-web/src/components/ui
git commit -m "feat(web): 统一现代工作台页面原语"
```

### 任务 7：同步仓库文档并完成阶段验收

**文件：**
- 修改：`README.md`
- 修改：`CLAUDE.md`
- 修改：`AGENTS.md`
- 修改：`ai-workspace-web/README.md`（仅当文件存在）
- 修改：`ai-workspace-web/CLAUDE.md`
- 修改：`ai-workspace-web/AGENTS.md`

- [ ] **步骤 1：同步文档约定**

写明 `WorkspaceShell`、`ProductRail`、`DomainNav`、`ContextPanel`、页面原语、产品域导航唯一入口和响应式策略。根 README 只更新用户可见架构说明；代理文档更新编码约束和组件职责。

- [ ] **步骤 2：执行纯文档一致性检查**

运行：

```bash
rg -n "WorkspaceShell|ProductRail|ContextPanel|DomainNav" README.md CLAUDE.md AGENTS.md ai-workspace-web
rg -n "Sidebar \+ Header|旧式后台|264px" README.md CLAUDE.md AGENTS.md ai-workspace-web
git diff --check
```

预期：第一条在目标文档和实现中均有命中；第二条只允许出现在历史设计规格或迁移说明；`git diff --check` 无输出。

- [ ] **步骤 3：执行阶段完整验证**

运行：

```bash
cd ai-workspace-web
pnpm run openapi:check
pnpm exec vue-tsc --noEmit
pnpm test
pnpm build
```

预期：OpenAPI contract check passed；TypeScript 退出码 0；全部测试通过；Vite build 成功。

- [ ] **步骤 4：检查变更范围与私密文件**

运行：

```bash
git status --short
git diff --name-only
git diff --check
```

预期：只包含本计划列出的前端基础、布局、路由、测试和文档文件；不包含 `.env`、日志、构建产物或凭据。

- [ ] **步骤 5：提交阶段文档与验收结果**

```bash
git add README.md CLAUDE.md AGENTS.md ai-workspace-web/README.md ai-workspace-web/CLAUDE.md ai-workspace-web/AGENTS.md
git commit -m "docs(web): 同步现代工作台基础架构"
```

如果 `ai-workspace-web/README.md` 不存在，不创建仅用于重复根 README 的文件，并从 `git add` 中省略该路径。

## 后续独立计划

完成本计划后，依次编写并执行：

1. `modern-workspace-core-ai-pages`：Dashboard、Chat、RAG、Knowledge、Agent、Workflow。
2. `modern-workspace-resource-admin-pages`：Memory、Evaluation、Extensions、Observability、System、File、Profile。
3. `modern-workspace-backend-optimization-and-qa`：必要聚合接口、跨服务契约、全断点视觉 QA、可访问性和最终回归。

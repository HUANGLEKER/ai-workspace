# AI Workspace Design System (`DESIGN.md`)

> **Version**: 2.0 ("Precision Slate")  
> **Scope**: `ai-workspace-web/` (React 19 + TypeScript + Vite 6 + Tailwind CSS v4 + Radix UI + TanStack Router/Query/Table + `@xyflow/react`)  
> **Status**: Finalized Design System & Implementation Contract for Global Frontend Redesign

---

## 1. Product Design Positioning & Core Principles

**AI Workspace** is a multi-module enterprise AI engineering workbench spanning **24 routes across 10 domains**: Dashboard, AI Chat, Knowledge Base (Bases, Documents, RAG Q&A), Memory Center, Prompt Center, Agent & Multi-Agent Teams, Visual Workflow DAG Studio, Evaluation (Datasets, Experiments, Reports), Extensions (Files, Tools, Plugins, Webhooks, MCP), Observability & System Monitor, and Admin (Users, Models, Jobs).

### Core Design Principles
1. **Precision Over Decoration**: Visual hierarchy comes from crisp `1px` structural hairlines, disciplined surface stepping, and clear typography—never gradients, drop-shadow soup, or frosted glass.
2. **Dense Yet Calm**: Built for multi-hour engineering work. High information density in tables, inspectors, and DAG studios coexists with calm, unboxed editorial readability in Chat and RAG streams.
3. **Strict Semantic Color**: Neutral cool-slate surfaces dominate 92%+ of the viewport. Restrained cobalt blue marks interactive intent (primary action, active route, focus ring). Emerald, amber, red, and sky are strictly reserved for operational status, telemetry, and typed node cues.
4. **Equal-Citizen Light & Dark Modes**: Both themes share identical structural hierarchy, hairline contrast, and WCAG AA (≥4.5:1) text legibility—including destructive buttons, syntax highlighting, Mermaid diagrams, and React Flow canvases.
5. **Accessible, Honest States**: Every interactive element exposes keyboard focus (`:focus-visible`), accessible names, and explicit loading, empty, error, and confirmation states—never native browser alerts or silent query failures.

---

## 2. Design Exploration & Visual Reference Baselines

### MCP Environment Record
- **Google Stitch MCP** and **Figma MCP** servers are **not connected** in this runtime environment. No external Stitch/Figma tool calls, design files, or URLs were fabricated.
- Visual exploration and finalization were conducted via high-fidelity interface-only mockups (`generate_image`, 16:9, zero device frames), grounded directly in the real `ai-workspace-web/` codebase audit, followed by live browser verification.

### Direction Selection Summary
Three genuinely distinct global directions were explored and benchmarked across 5 criteria (multi-module fit, density & efficiency, Light/Dark parity, cross-view consistency, and Tailwind v4 + Radix UI maintainability):

| Direction | Reference Inspiration | Score | Outcome | Exploration Artifact |
|---|---|---:|---|---|
| **A. Precision Slate** | Linear, Raycast | **25.0 / 25** | **Selected (Primary System)** | `concept_a_precision_slate_1797259604706.jpg` |
| **B. Warm Studio** | Claude, Notion | 18.0 / 25 | Borrowed unboxed editorial prose + collapsible RAG Citation Inspector | `concept_b_warm_studio_1797259608444.jpg` |
| **C. Monochrome Technical** | Vercel Geist | 22.5 / 25 | Borrowed hairline-first zero-shadow resting surfaces + semantic-only status dots | `concept_c_monochrome_tech_1797259610656.jpg` |

### Finalized Visual Acceptance Baselines
Artifact directory: `/home/antigravity/.gemini/jetski/brain/91dbb09294555c857c1042b4c5dc3323/`

1. **Light Mode Chat & Workspace Shell**: `concept_a_precision_slate_1797259604706.jpg`
2. **Dark Mode Knowledge RAG Split Workspace & Citation Inspector**: `final_dark_rag_workspace_1797259817201.jpg`
3. **Light Mode Full-Bleed Workflow Studio (React Flow + Typed Nodes + Inspector)**: `final_light_workflow_studio_1797259816795.jpg`

---

## 3. Visual Language & Color Token System

All colors live as CSS custom properties in `ai-workspace-web/src/styles/global.css` (`:root` and `.dark`) and are exposed to Tailwind CSS v4 via `@theme`. **Business pages and UI primitives MUST consume semantic tokens only**—never raw Tailwind palette classes (`zinc-*`, `violet-*`, `indigo-*`, `slate-*`, `black/40`) for chrome or surfaces.

### 3.1 Core Semantic Palette (Light & Dark)

| CSS Variable | Tailwind Utility | Light (`:root`) | Dark (`.dark`) | Usage & WCAG AA Guarantee |
|---|---|---:|---:|---|
| `--c-canvas` | `bg-canvas` | `#F8FAFC` | `#0B0E14` | Root app backdrop, page canvas, chat reading canvas |
| `--c-surface` | `bg-surface` | `#FFFFFF` | `#11151E` | Panels, cards, tables, inputs, GlobalHeader, DomainNav, Inspectors |
| `--c-surface-subtle` | `bg-surface-subtle` | `#F1F5F9` | `#161B26` | ProductRail, Session Sidebar, table headers, sunken wells, user chat pill |
| `--c-surface-raised` | `bg-surface-raised` | `#FFFFFF` | `#1B2230` | Dialogs, popovers, dropdowns, active tab pill, CommandPalette |
| `--c-surface-hover` | `bg-surface-hover` | `#EEF2F6` | `#1E2636` | Hover state for list rows, ghost buttons, menu items |
| `--c-overlay` | `bg-overlay` | `rgb(15 23 42 / 0.42)` | `rgb(2 6 14 / 0.68)` | Modal/drawer/palette backdrop (replaces hardcoded `bg-black/40\|45\|60`) |
| `--c-line` | `border-line` | `#E2E8F0` | `#232B3A` | Primary `1px` structural hairline border & dividers |
| `--c-line-strong` | `border-line-strong` | `#CBD5E1` | `#334155` | Hover borders, form control hover, `<kbd>` keycaps |
| `--c-ink` | `text-ink` | `#0F172A` | `#F1F5F9` | Primary headings, body text, table cell values (≥14:1 contrast) |
| `--c-ink-secondary` | `text-ink-secondary` | `#475569` | `#94A3B8` | Secondary descriptions, form labels, prose quotes (≥6.3:1 contrast) |
| `--c-ink-muted` | `text-ink-muted` | `#52627A` | `#7D8DA6` | Metadata, timestamps, table headers, placeholders (≥5.6:1 on `#F1F5F9` light, ≥4.6:1 dark) |
| `--c-primary` | `bg-primary` | `#2563EB` | `#2563EB` | Solid primary CTA fill, active indicator bar (`#FFF` fg = **5.17:1 AA**) |
| `--c-primary-hover` | `bg-primary-hover` | `#1D4ED8` | `#1D4ED8` | Primary button hover (`#FFF` fg = **6.70:1 AA** in both modes) |
| `--c-primary-fg` | `text-primary-fg` | `#FFFFFF` | `#FFFFFF` | Text/icon on solid `--c-primary` |
| `--c-primary-text` | `text-primary-text` | `#2563EB` | `#60A5FA` | Text links, inline interactive accents (≥5.1:1 light, ≥7.1:1 dark) |
| `--c-accent` | `bg-accent` | `#EFF6FF` | `rgb(59 130 246 / 0.14)` | Active nav item, selected list item, toggled filter pill |
| `--c-accent-fg` | `text-accent-fg` | `#1D4ED8` | `#93C5FD` | Foreground on `--c-accent` |
| `--c-focus-ring` | `ring-focus` | `#2563EB` | `#60A5FA` | Keyboard `:focus-visible` `2px` ring |

### 3.2 Semantic Status & Destructive Tokens (WCAG AA Fixed)

> **Critical Contrast Fix**: Previously, `Button variant="destructive"` rendered `text-white` over dark `--c-danger: #fda29b` (~1.9:1, unreadable). Solid destructive fill is now cleanly separated from text/badge foreground tokens.

| CSS Variable | Light | Dark | Usage |
|---|---:|---:|---|
| `--c-success` | `#047857` | `#34D399` | Text/icon/dot for `UP`, `SUCCEEDED`, `SUCCESS`, `DONE`, `APPROVED`, `已引用` (≥5.2:1 on `#ECFDF5`) |
| `--c-success-bg` | `#ECFDF5` | `rgb(16 185 129 / 0.14)` | Subtle badge/alert surface |
| `--c-warning` | `#B45309` | `#FBBF24` | Text/icon/dot for `WAITING`, `APPROVAL_REQUIRED`, `PENDING`, `UNKNOWN` |
| `--c-warning-bg` | `#FFFBEB` | `rgb(245 158 11 / 0.14)` | Subtle badge/alert surface |
| `--c-danger` | `#B91C1C` | `#F87171` | Error text, danger ghost/outline buttons, `FAILED`/`DOWN`/`REJECTED` badges (≥5.9:1 on `#FEF2F2`) |
| `--c-danger-bg` | `#FEF2F2` | `rgb(239 68 68 / 0.14)` | Error alert & danger badge surface |
| `--c-danger-solid` | `#DC2626` | `#DC2626` | Solid destructive button fill (`#FFFFFF` fg = **4.83:1 AA** in both modes) |
| `--c-danger-solid-hover` | `#B91C1C` | `#B91C1C` | Solid destructive button hover (`#FFFFFF` fg = **6.47:1 AA** in both modes) |
| `--c-danger-fg` | `#FFFFFF` | `#FFFFFF` | Foreground on `--c-danger-solid` |
| `--c-info` | `#0369A1` | `#38BDF8` | `RUNNING`, `PROCESSING`, `DISPATCHING`, informational alerts (≥5.5:1 on `#F0F9FF`) |
| `--c-info-bg` | `#F0F9FF` | `rgb(14 165 233 / 0.14)` | Info badge/alert surface |

### 3.3 Legacy Alias Removal
All legacy migration aliases (`--surface-base`, `--surface-sunken`, `--rail-surface`, `--header-surface`, `--shadow-panel`, `--shadow-float`, `--shadow-rail`) have been removed after full convergence onto `--c-*` semantic tokens.

### 3.4 Code Blocks (`hljs`), Scrollbars & `@xyflow/react` Theming
- **Code Blocks (`.prose .code-block`)**: Container uses `border-color: var(--c-line)`, `background: var(--c-surface)` (light) / `var(--c-surface-subtle)` (dark), toolbar uses `background: var(--c-surface-subtle)` / `border-bottom: 1px solid var(--c-line)`, copy text uses `var(--c-ink-muted)` and success uses `var(--c-success)`. Syntax colors use dedicated CSS tokens (`--hl-keyword`, `--hl-string`, `--hl-number`, `--hl-comment`, `--hl-var`) tuned for ≥4.5:1 contrast in both light and dark modes (zero raw `--color-zinc-*` / `--color-violet-*`).
- **Scrollbars**: Thumb uses `var(--c-line-strong)` (hover `var(--c-ink-muted)`), track transparent.
- **React Flow (`@xyflow/react`)**: Override React Flow variables on `.react-flow` so light and dark modes match seamlessly:
  - `--xy-background-color: var(--c-canvas)`
  - `--xy-background-pattern-dots-color: var(--c-line-strong)`
  - `--xy-node-background-color: var(--c-surface)`
  - `--xy-node-color: var(--c-ink)`
  - `--xy-node-border-default: 1px solid var(--c-line)`
  - `--xy-node-border-selected: 1.5px solid var(--c-primary)`
  - `--xy-edge-stroke-default: var(--c-ink-muted)`
  - `--xy-edge-stroke-selected: var(--c-primary)`
  - `--xy-controls-button-background-color: var(--c-surface)`
  - `--xy-controls-button-background-color-hover: var(--c-surface-hover)`
  - `--xy-controls-button-color: var(--c-ink)`
  - `--xy-controls-button-border-color: var(--c-line)`
  - `--xy-minimap-background-color: var(--c-surface)`
  - `--xy-minimap-mask-background-color: var(--c-overlay)`
- **Dead CSS Removal**: Remove `.chat-virtual-scroller` and `.vue-recycle-scroller__item-wrapper` from `global.css`.

---

## 4. Typography Scale, Font Stacks & Tabular Precision

### 4.1 Font Stacks (Registered in `@theme`)
- **`--font-sans`**: `'Inter', -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'Noto Sans SC', sans-serif`
- **`--font-mono`**: `'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`
- Keep system fallback instant (no render-blocking third-party CDN calls required in offline/intranet deployments; use local/system font metrics with `text-rendering: optimizeLegibility` and `-webkit-font-smoothing: antialiased`).

### 4.2 Type Scale (No Oversized Hero Headings)

| Role | Size / Line Height | Weight | Tracking | Class Pattern |
|---|---:|---:|---|---|
| **Page Title (`h1`)** | `18px / 24px` | `600` | `-0.015em` | `text-lg font-semibold tracking-tight text-ink` |
| **Section / Card / Dialog Title** | `14px / 20px` | `600` | `-0.01em` | `text-sm font-semibold tracking-tight text-ink` |
| **KPI Metric Value** | `24px / 30px` | `600` | `-0.02em` | `text-2xl font-semibold tracking-tight tabular-nums text-ink` |
| **Body / Form / Table Cell** | `13px–14px / 20px` | `400` | `0` | `text-[13.5px] leading-5 text-ink` or `text-sm` |
| **Chat / RAG Markdown Prose** | `14px / 24px` | `400` | `0` | `text-sm leading-6` (`max-w-[740px]`) |
| **Compact Control / Nav / Table Header** | `12px / 16px` | `500` | `0` | `text-xs font-medium` |
| **Micro Badge / Keycap / Timestamp** | `11px / 14px` | `500` | `0.01em` | `text-[11px] font-medium` |
| **Code / IDs / Cron / Offsets / URLs** | `12px / 18px` | `400–500` | `0` | `font-mono text-xs tabular-nums` |

### 4.3 Tabular Numerals Rule
Apply `tabular-nums` unconditionally to:
- All `StatStrip` KPI values
- Token counts, costs (`$0.0042`), latencies (`ms`), percentages, retry counts
- Table numeric columns (`ID`, `Run ID`, `totalCalls`, `unknownCalls`, `totalTokens`, `cost`, `latencyMs`, `inputPricePer1k`, `outputPricePer1k`, file sizes, timestamps)
- Pagination counters (`共 128 条 · 第 1 / 9 页`)

---

## 5. Spacing, Border Radius, Elevation & Motion

### 5.1 Spacing (4px Base Grid)
- Micro gap (icon ↔ label, inline badges): `4px` (`gap-1`) or `6px` (`gap-1.5`)
- Control group / toolbar / form actions: `8px` (`gap-2`)
- Card / Inspector internal padding: `16px` (`p-4`), compact header `px-4 py-3`
- Page shell rhythm: `p-4 sm:p-5` (`16px` mobile / `20px` desktop), section gap `gap-5` (`20px`), grid gap `gap-4` (`16px`)

### 5.2 Border Radius Tokens
| Token | Value | Usage |
|---|---:|---|
| `--radius-sm` | `6px` | Badges, compact icon buttons, `<kbd>`, code copy button, DAG handles |
| `--radius-control` | `8px` | Buttons, Inputs, Selects, Textareas, Tabs, Nav items, user chat pill |
| `--radius-panel` | `10px` | Cards, StatStrip tiles, DataTable shell, Composer frame, RAG source items, Workflow nodes |
| `--radius-dialog` | `12px` | Dialogs, CommandPalette, Drawers/Sheets |

### 5.3 Hairline-First Elevation Rules
- **Level 0 (Resting Chrome & Content)**: `box-shadow: none`. Separation is achieved exclusively with `1px solid var(--c-line)` and surface stepping (`canvas` → `surface` → `surface-subtle`). Applies to `ProductRail`, `DomainNav`, `GlobalHeader`, `Card`, `StatStrip`, `DataTable`, chat messages, and inline panels.
- **Level 1 (Popovers / Menus / Tooltips)**: `--shadow-popover`: Light `0 4px 16px -4px rgb(15 23 42 / 0.10), 0 1px 3px rgb(15 23 42 / 0.06)` / Dark `0 8px 24px -4px rgb(0 0 0 / 0.45)`.
- **Level 2 (Dialogs / CommandPalette / Sheets)**: `--shadow-dialog`: Light `0 16px 40px -12px rgb(15 23 42 / 0.18), 0 2px 6px rgb(15 23 42 / 0.06)` / Dark `0 24px 56px -12px rgb(0 0 0 / 0.60)`.
- **Zero Glassmorphism**: `GlobalHeader`, sidebars, and cards use **100% opaque solid surfaces** (no `backdrop-blur-md`). Subtle backdrop dimming (`bg-overlay`) is permitted only behind modal overlays.

### 5.4 Motion Tokens
- `--duration-fast: 120ms` (hover, border color, focus, icon swap)
- `--duration-standard: 180ms` (drawer, dialog, accordion, tab indicator)
- Easing: `cubic-bezier(0.2, 0, 0, 1)`
- Strictly honor `@media (prefers-reduced-motion: reduce)` by collapsing animations/transitions to `0.01ms`.

---

## 6. Global Application Shell & Navigation Architecture

`src/styles/design.ts` MUST be the **single runtime source of truth** imported by `AppLayout.tsx`, `PageShell`, and split workspaces—eliminating all hardcoded width/height drift.

```ts
export const appShell = {
  rail: 'w-[56px]',
  domainNav: 'w-[212px]',
  topbar: 'h-12',                 // 48px
  subNavBar: 'h-10',              // 40px tablet md-only sub-nav
  sessionSidebar: 'w-[252px]',
  inspectorPanel: 'w-[320px]',
} as const

export const pageWidths = {
  reading: 'max-w-[920px]',
  content: 'max-w-[1200px]',
  wide: 'max-w-[1440px]',
  full: 'max-w-none',
} as const
```

### 6.1 Brand Mark (Replacing `<Sparkles />`)
Replace `<Sparkles />` in `AppLayout.tsx`, mobile drawer, and `LoginPage.tsx` with a dedicated `<BrandMark />` SVG component: a `28×28` (`36×36` on Login) rounded `8px` geometric workspace monogram (interlocking architectural nodes/grid on `bg-ink text-canvas` or `bg-primary text-primary-fg`)—clean, timeless, zero AI-sparkle cliché.

### 6.2 Desktop ProductRail (`md+`, `w-[56px]`)
- Surface: `bg-surface-subtle border-r border-line` (**zero rail drop shadow**).
- Top: `<BrandMark />` linking to `/dashboard` (`aria-label="AI Workspace 首页"`).
- Middle: Scrollable vertical icon stack (`gap-1`). Each domain renders a `36×36` (`h-9 w-9`) rounded-`8px` `<Link>` wrapped in Radix `<Tooltip>` showing `domain.label` on the right (`side="right"`), while keeping `aria-label={domain.label}` (preserving E2E `getByRole('link', { name: '系统' })` and all domain links!).
- Active state: `bg-accent text-accent-fg` + crisp `2px` wide, `18px` tall left cobalt indicator bar (`bg-primary rounded-r-full`).
- Bottom utility anchor (optional divider): clean visual breathing room; theme toggle & account menu live in `GlobalHeader` so they remain accessible on mobile too.

### 6.3 Secondary DomainNav & Tablet Dead-Zone Fix
- **Desktop (`lg+`, ≥1024px)**: When `activeDomain.items.length > 1`, render vertical `w-[212px] border-r border-line bg-surface px-2.5 py-3` sidebar showing domain heading (`11px uppercase-free semibold text-ink-muted px-2 mb-2`) and `h-8` nav links (`rounded-[var(--radius-control)] px-2.5 text-[13px] font-medium`).
- **Tablet (`md` only, `768px–1023px`) — Critical Fix**: Render a horizontal sub-navigation strip (`flex lg:hidden h-10 shrink-0 items-center gap-1 overflow-x-auto border-b border-line bg-surface px-4`) directly beneath `GlobalHeader` whenever `activeDomain.items.length > 1`. This completely eliminates the tablet dead-zone for Knowledge, Agent, Evaluation, Extensions, Observability, and System sub-routes.

### 6.4 GlobalHeader (`h-12` / `48px`, Solid Surface)
- `flex h-12 shrink-0 items-center justify-between border-b border-line bg-surface px-3 sm:px-4` (**no `backdrop-blur`**).
- **Left**: Mobile menu button (`md:hidden`, `aria-label="打开导航菜单"`) + structured breadcrumb: `{activeDomain.label}` (`text-ink-muted`) `/` `{activeItem.title}` (`font-semibold text-ink`) (single-item domains show leaf title cleanly).
- **Right**:
  1. `CommandPalette` trigger: On `sm+`, compact `h-8 w-44 justify-between` bordered button (`bg-surface-subtle/60 border-line text-ink-muted hover:border-line-strong`) with `<Search />`, `快速跳转…`, and `<kbd>⌘K</kbd>`. On `<sm`, `icon` button (`aria-label="打开命令面板"`).
  2. Theme cycle button (`aria-label="切换主题（当前：...）"` — preserves E2E `/切换主题/` matcher).
  3. Account dropdown (`Radix DropdownMenu`): renders `userInfo.avatar` (`<img>` with `onError` fallback to initial monogram) + truncated nickname + chevron; menu includes `个人信息` (`/profile`) and `退出登录` (`text-danger`).

### 6.5 Mobile Navigation Drawer (`<768px`)
- Refactor from hand-rolled `div` to **Radix `Dialog` (`Sheet` side="left")** (`w-72 max-w-[85vw] bg-surface border-r border-line shadow-[var(--shadow-dialog)]`) so focus trapping, `Escape` dismissal, `aria-modal="true"`, and scroll locking work natively.

### 6.6 CommandPalette (`Cmd/Ctrl + K`)
- Upgrade `src/layout/CommandPalette.tsx` with:
  - Full keyboard navigation: `ArrowDown` / `ArrowUp` cycling active index, `Enter` navigating to highlighted item, `Escape` closing.
  - Domain grouping headers (`对话`, `知识`, `工作流`, `系统`, etc.) + quick action section (`切换主题`, `个人信息`, `退出登录`).
  - Preserve exact placeholder `'搜索页面、功能或路由路径…'` and visible item titles (`'工作流编排'`, etc.) for E2E compatibility.

### 6.7 Router Fallback & Suspense
- Add `notFoundComponent` in `src/router/index.tsx` rendering a centered `EmptyState` (`404 · 页面不存在` + `返回工作台` button).
- Replace plain-text Suspense fallback (`正在加载模块…`) with a structured subtle skeleton shell matching `PageShell` rhythm.

---

## 7. Shared Component Library & Variants (`src/components/`)

All shared primitives export from `src/components/ui/index.ts`.

### 7.1 Existing Primitives — Upgrades & Bug Fixes

| Component | Key Changes & Variants |
|---|---|
| **`Button`** | Variants: `default` (cobalt solid), `secondary` (`bg-surface-subtle text-ink border border-line`), `outline` (`border border-line bg-surface text-ink hover:bg-surface-hover`), `ghost` (`text-ink-secondary hover:bg-surface-hover hover:text-ink`), `destructive` (`bg-[var(--c-danger-solid)] text-[var(--c-danger-fg)] hover:bg-[var(--c-danger-solid-hover)]` — **fixes dark contrast**), `destructive-outline` (`border border-danger/30 text-danger hover:bg-danger-bg`). Sizes: `xs` (`h-7 px-2.5 text-xs`), `sm` (`h-8 px-3 text-xs`), `md` (`h-9 px-3.5 text-[13px]`), `lg` (`h-10 px-4 text-sm`), `icon` (`h-8 w-8`), `icon-sm` (`h-7 w-7`). Add **`loading?: boolean`** prop (auto-disables, sets `aria-busy="true"`, renders `<Loader2 className="h-3.5 w-3.5 animate-spin" />`). Active tactile press: `active:translate-y-[0.5px]`. |
| **`Input` / `Textarea` / `Select`** | Height `h-9` (add `size="sm"` `h-8` for compact toolbars/inspectors). `rounded-[var(--radius-control)] border border-line bg-surface hover:border-line-strong focus-visible:border-[var(--c-focus-ring)] focus-visible:ring-2 focus-visible:ring-[var(--c-focus-ring)]/20`. Error prop `invalid?: boolean` → `aria-invalid="true" border-danger focus-visible:ring-danger/20`. |
| **`Badge`** | `rounded-[var(--radius-sm)]` (crisp `6px` technical pills instead of overly bubbly full-pills, with optional `pill` prop). Variants: `default` (`bg-accent text-accent-fg`), `secondary` (`bg-surface-subtle text-ink-secondary`), `success` (`bg-success-bg text-success`), `warning` (`bg-warning-bg text-warning`), `danger` (`bg-danger-bg text-danger`), `info` (`bg-info-bg text-info`), `outline` (`border border-line text-ink-secondary`). Optional `dot?: boolean` renders a `6px` semantic status dot. |
| **`Card`** | **Zero drop-shadow** (`rounded-[var(--radius-panel)] border border-line bg-surface text-ink`). Tighter default padding (`CardHeader: px-4 py-3.5`, `CardContent: px-4 pb-4`). Add `CardFooter` (`border-t border-line px-4 py-3 bg-surface-subtle/40`). |
| **`PageShell` / `PageHeader` / `StatStrip`** | `PageShell` accepts `width?: 'reading' \| 'content' \| 'wide' \| 'full'` (default `'wide'` = `1440px`) from `design.ts`, responsive padding `p-4 md:p-5`. `PageHeader` enforces `18px` title + `13px` muted description + right action slot + optional bottom hairline `divided`. `StatStrip` uses flat hairline tiles (`border border-line bg-surface rounded-[var(--radius-panel)] p-4`, zero shadow), optional `loading` skeleton mode, strict `tabular-nums`, and optional trend/status hint. |
| **`DataTable`** | Flat hairline shell (`rounded-[var(--radius-panel)] border border-line bg-surface`, zero shadow). Subtle header (`bg-surface-subtle/80 h-9 text-xs font-medium text-ink-muted`), row padding `py-2.5` (`compact` mode `py-2`), active sort icons (`ArrowUp` / `ArrowDown` vs muted `ArrowUpDown`) + `aria-sort` attribute on `<th>`. Built-in **`isLoading`** (5 animated skeleton rows matching column count), **`isError` + `onRetry`** (`ErrorState`), **`emptyTitle`/`emptyText`/`emptyDescription`/`emptyAction`** (`EmptyState`), optional `selectedRowId` highlight + `aria-selected` on clickable rows, and `tabular-nums` pagination bar. |
| **`Dialog`** | **Fixes `560px` width cap bug**: replace hardcoded `w-[min(94vw,560px)]` with `size?: 'sm' (max-w-md / 448px) \| 'md' (max-w-lg / 512px) \| 'lg' (max-w-2xl / 672px) \| 'xl' (max-w-4xl / 896px) \| 'full' (calc(100vw-2rem))` using `w-[calc(100vw-2rem)]` so `className` overrides also work cleanly. Captures `document.activeElement` on mount and restores focus via `onCloseAutoFocus` for controlled dialogs. Only pass `aria-describedby={undefined}` when no description is present. Backdrop uses `bg-overlay`. |
| **`Tabs`** | Variants: `pill` (segmented `bg-surface-subtle border border-line p-0.5 rounded-[var(--radius-control)]`, active `bg-surface-raised text-ink border border-line/60`) and `underline` (clean hairline bottom border with `2px` cobalt active bar — ideal for full-bleed studios and detail pages). |
| **`MarkdownView`** | Fix copy button text to consistent Chinese (`复制` → `已复制` / `复制失败`, matching `markdown.ts`). Subscribe to `useThemeStore((s) => s.isDark)` and re-render Mermaid SVGs with `theme: isDark ? 'dark' : 'neutral'` when theme toggles. Prose uses `prose-slate dark:prose-invert` synced to CSS vars. |
| **`SlideCaptcha`** | Fluid width `w-full max-w-[300px]` so it never overflows on `320px–360px` mobile screens inside `LoginPage` card padding. |

### 7.2 New Shared Primitives to Add in `src/components/ui/`

| New Primitive | Purpose |
|---|---|
| **`StatusBadge`** | Accepts raw backend status string (`DONE`, `PROCESSING`, `FAILED`, `SUCCEEDED`, `APPROVAL_REQUIRED`, `WAITING`, `UNKNOWN`, `UP`, `DOWN`, `PENDING`, `RUNNING`, etc.), automatically maps to semantic `Badge` variant + `dot` + `localizeStatus(status)` Chinese display label. Eliminates all raw English status badges across 24 pages. |
| **`ConfirmDialog`** | Radix `Dialog` replacement for all **18 `window.confirm()`** calls. Supports `title`, `description`, `confirmText`, `cancelText`, `variant="destructive" \| "default"`, and async `loading` state. |
| **`PromptDialog`** | Radix `Dialog` replacement for both **`window.prompt()`** calls (Chat & RAG session rename). Includes labeled `Input`, Enter-to-submit, validation, and loading state. |
| **`EmptyState`** | Unified empty placeholder: `36×36` muted icon badge (`bg-surface-subtle border border-line`), concise `14px` title, optional `12px` description, optional action CTA button. |
| **`ErrorState`** | Unified query/section failure surface (`border-danger/25 bg-danger-bg/50` or clean inline block) with `AlertCircle` icon, localized error message, and `重试` (`onRetry`) button. Used across all 24 pages for `isError` states. |
| **`InlineAlert`** | Compact banner (`info`, `warning`, `danger`, `success`) for contextual callouts (e.g., Login error, MCP `stdio` workflow restriction notice, custom provider `apiUrl`+`apiKey` pairing hint, `unknownCalls` telemetry caveat). |
| **`Skeleton`** | Lightweight pulse block (`bg-surface-subtle animate-pulse rounded-[var(--radius-sm)]`) + `SkeletonRows` / `SkeletonCards` helpers. |
| **`Tooltip`** | Thin Radix `@radix-ui/react-tooltip` wrapper (`TooltipProvider`, `Tooltip`) with `bg-ink text-canvas text-xs px-2 py-1 rounded-[var(--radius-sm)] shadow-[var(--shadow-popover)]` — required for ProductRail icons and icon-only action buttons. |
| **`FormField`** | Wraps `<label htmlFor>`, required asterisk, control slot, optional hint, and accessible error message (`text-xs text-danger`). Eliminates placeholder-only form dialogs (e.g. `EvalDatasetPage`, `EvalExperimentPage`). |
| **`PageToolbar`** | Standard horizontal filter/search/action bar (`flex flex-wrap items-center justify-between gap-2`) placed directly above `DataTable` or card grids. |
| **`Sheet`** | Radix `Dialog`-backed slide-over panel (`side="left" \| "right"`) used for Mobile Navigation Drawer, mobile Chat/RAG Session Sidebar, RAG Citation Inspector on narrow screens, and Eval/Run detail drawers. |

---

## 8. The 9 Canonical Interactive & Page States

Every component and page MUST honor all 9 states explicitly:

| # | State | Visual & Behavioral Specification |
|---|---|---|
| 1 | **Default** | Clean `1px` `border-line`, resting surface (`bg-surface` or `bg-surface-subtle`), zero drop-shadow, crisp contrast. |
| 2 | **Hover** | `120ms` transition to `bg-surface-hover` (lists/ghost), `border-line-strong` (inputs/outline), or `bg-primary-hover` (primary CTA). |
| 3 | **Focus** | Keyboard-only `:focus-visible`: `2px solid var(--c-focus-ring)` with `2px` offset (inputs use border color + `2px` soft ring). Hidden row actions (Chat/RAG sessions) MUST reveal on both `group-hover:opacity-100` AND `group-focus-within:opacity-100`. |
| 4 | **Active / Selected** | Buttons: `active:translate-y-[0.5px]`. Nav/list/table selected rows: `bg-accent text-accent-fg` + optional `2px` left `bg-primary` bar. Toggle buttons (`联网搜索`, `记忆增强`): `aria-pressed="true"` with `bg-accent text-accent-fg border-primary/30`. |
| 5 | **Disabled** | `opacity-45 cursor-not-allowed pointer-events-none`; retains hairline border without hover flicker. |
| 6 | **Loading** | Buttons: `loading` spinner + `aria-busy="true"` + disabled. Tables/KPIs/Cards: `Skeleton` placeholders matching final layout geometry (no layout shift). Streaming AI: inline blinking caret + compact subtle status pill (`statusText`). |
| 7 | **Empty** | Structured `EmptyState` with icon, clear guidance, and primary next step (e.g., Chat/RAG starter prompt chips, "新建知识库", "新建 Agent", "点击画布节点查看属性"). |
| 8 | **Error** | Query errors render `ErrorState` with `重试` action (never silently show empty state). Mutation errors fire `toast.error(localizeRequestError(msg))` + inline `InlineAlert` inside forms/dialogs. Invalid inputs set `aria-invalid="true"` + red border + field error text. |
| 9 | **Success** | `toast.success(...)` with emerald icon, inline copy confirmation (`复制` → `已复制` with `Check` icon in `text-success` for 1.5s), and `StatusBadge` (`成功` / `已完成` / `正常` / `已引用`). |

---

## 9. Page Layout Specifications (All 24 Routes)

### 9.1 Conversational Split Workspaces (`chat-rag-domain`)
Extract shared UI primitives into `src/features/conversation/` (`SessionSidebar`, `MessageThread`, `ConversationComposer`, `ConversationHeader`, `RagCitationInspector`, `SystemPromptDialog`) to eliminate duplication between `ChatPage` and `KnowledgeRagPage` while preserving all SSE/run-lifecycle/ID-binding invariants.

- **`/chat` (`ChatPage.tsx`)**:
  - Full-height split (`h-full flex min-h-0 bg-canvas`).
  - **Left Session Sidebar (`w-[252px]`)**: Collapsible on desktop, Radix `Sheet` drawer on `<lg` via toolbar toggle button. Contains compact `新建对话` button, local session search input, grouped `已置顶` / `全部对话` sections, and keyboard/touch-accessible row actions (`group-hover:opacity-100 group-focus-within:opacity-100` + `PromptDialog` rename + `ConfirmDialog` delete).
  - **Contextual Top Toolbar (`h-11 border-b border-line bg-surface px-4`)**: Sidebar toggle, session title, locked model badge (`绑定模型：xxx`) or compact model `<Select>` for new sessions, right-aligned toggle chips (`联网搜索`, `记忆增强` with `aria-pressed`), and `系统提示词` button.
  - **Message Stream (`max-w-[760px] mx-auto`)**:
    - Empty state: Calm centered workspace greeting + 3–4 clickable starter prompt chips (no decorative hero illustrations).
    - User message: Right-aligned compact pill (`max-w-[78%] rounded-[var(--radius-panel)] bg-surface-subtle border border-line px-3.5 py-2.5 text-sm text-ink`).
    - Assistant message: **Unboxed editorial prose** directly on canvas (`w-full`, crisp `MarkdownView`, syntax-highlighted code blocks with localized copy). Compact bottom metadata/action bar: `Tokens: 1,248` (`tabular-nums`, or `未采集` when `null`), Copy answer, Regenerate (`regenerateMessageId`), Delete (`ConfirmDialog`).
    - Recalled Memories: Flat collapsible hairline strip above/below response (`border-t border-line`), never nested shadow cards.
  - **Docked Composer**: `max-w-[760px] mx-auto` single bordered frame (`rounded-[var(--radius-panel)] border border-line bg-surface focus-within:border-[var(--c-focus-ring)]`) containing auto-growing textarea, helper hint (`Enter 发送 · Shift+Enter 换行`), and cobalt Send / solid Red Stop button.
- **`/knowledge/rag` (`KnowledgeRagPage.tsx`)**:
  - Shares the exact `SessionSidebar` + `MessageThread` + `ConversationComposer` architecture, with KB `<Select>` pinned cleanly at top of sidebar.
  - **Collapsible Right Citation Inspector (`w-[320px] border-l border-line bg-surface`)**: Defaults open on `xl+` when active message has RAG `sources` (toggleable via compact citation pills under each assistant answer; opens as `Sheet` on `<xl`). Lists flat hairline-separated source entries showing **all required provenance fields** without losing any metadata: `file_name`, `source_kind`, `page_no`, `sheet_name`, `section_title`, `start_offset`–`end_offset` (`font-mono`), `cited` (`StatusBadge` emerald `已引用`), `quote`/`content` excerpt, and `entities` chips. Also displays token usage parity (`未采集` when `null`) and handles `deleteRagMessage` errors cleanly.

### 9.2 Agent & Full-Bleed Workflow Studio (`agent-workflow-domain`)
- **`/workflow` (`WorkflowPage.tsx` + `src/features/workflow/`)**:
  - **Full-Bleed Studio Layout** (`h-full flex flex-col bg-canvas`, NOT cramped inside `PageShell max-w-7xl` with `h-[440px]`).
  - Compact studio header (`px-4 py-2.5 border-b border-line bg-surface`): `<h1 className="text-base font-semibold">工作流编排</h1>` (preserves E2E heading matcher!), underline `Tabs` (`画布编排` / `运行记录` / `待审批 (N)`), and `+ 新建工作流` button.
  - **Canvas Tab (`flex-1 min-h-0 flex`)**:
    - Left collapsible Workflow List (`w-60 border-r border-line bg-surface-subtle/50`): search + list with active cobalt bar + `ConfirmDialog` delete.
    - Center React Flow Canvas (`flex-1 min-w-0 flex flex-col`): compact top hairline bar with workflow name/desc inputs, `保存`, `异步运行` (`runInput` popover or inline bar), and node palette chips (`+ LLM`, `+ RAG`, `+ Agent`, `+ AST 表达式`, `+ 条件`, `+ 审批`, `+ HTTP` — preserves E2E `+ LLM` button!). Full-height `<ReactFlow>` (`flex-1 min-h-[520px]`) with **custom typed nodes** (`3px` top accent bar by node type: neutral Start, cobalt LLM, sky RAG, indigo-free cyan Agent, slate Code/Condition, amber Approval, emerald HTTP; dark-mode-native CSS vars) + collapsible bottom live-events drawer when `activeRunId` is active.
    - Right Node Property Inspector (`w-80 border-l border-line bg-surface`): monospace node ID, type badge, labeled fields (`节点名称` preserving E2E `getByLabel('节点名称')`!), **dropdown pickers for KB (`listKnowledgeBases`) and Agent (`listAgents`)** with manual ID fallback, retry `0–10`, and `destructive-outline` Delete Node button.
  - **Runs & Approvals Tabs**: Full-width `PageShell width="wide"` with upgraded `DataTable`, `StatusBadge`, and `Dialog size="lg"` Run Steps inspector (fixing the `560px` modal cap).
- **`/agent` (`AgentPage.tsx` + `src/features/agent/`)**:
  - `PageShell` + underline `Tabs` (`单 Agent` / `Agent Team`).
  - Single Agent: Clean flat 3-col grid with model badge, status, Run/Edit/Delete (`aria-label` + `ConfirmDialog`), and a **right-hand `Sheet` (or split debugger pane)** for live Think → Act streaming steps + Enter-to-run (eliminating awkward scroll-to-bottom debugging). Create/Edit dialog uses model `<Select>` (from `listModels`) instead of raw text input.
  - Agent Team: Proper empty state, team cards/table, execution panel that accurately highlights `data.status` / `errorMsg` (never marking failed runs as success).

### 9.3 Knowledge, Memory, Prompt & Evaluation (`knowledge-eval-domain`)
All use `PageShell`, `PageToolbar`, `StatusBadge`, `ConfirmDialog`, `FormField`, `EmptyState`, `ErrorState`, and accessible icon `aria-label` + `Tooltip`:
- **`/knowledge/base`**: Flat 3-col KB cards with quick action links directly to `文档管理` and `知识库问答`, search filter, validated creation dialog.
- **`/knowledge/document`**: KB selector + **drag-and-drop upload dropzone** explicitly displaying supported extensions (`pdf/txt/md/doc/docx/xls/xlsx/png/jpg/jpeg/bmp/tif/tiff/webp`) and upload progress, search, `DataTable` with `StatusBadge`.
- **`/memory`**: Scope (`global`/`chat`/`rag` localized) & Type (`fact`/`preference`/`instruction` localized) filter chips + search + `DataTable` with toggle enable/disable (supports re-enabling) and `ConfirmDialog` delete.
- **`/prompt`**: Search + category filter pills + 3-col flat cards featuring **detected `{{variable}}` badges** (using existing `src/utils/promptVars.ts`), one-click Copy button, and `ConfirmDialog` delete.
- **`/evaluation/dataset`**: Split or stacked master-detail with explicit active row highlight on selected dataset, paginated cases table, labeled `FormField` dialogs (eliminating placeholder-only inputs), localized type badges.
- **`/evaluation/experiment`**: Labeled `FormField` create dialog with target selector, `StatusBadge`, auto-refresh indicator for `RUNNING` experiments, Compare dialog querying full experiment list.
- **`/evaluation/experiment/$id`**: `StatStrip` (explicitly rendering `未采集` for `null` token usage / `tokenDelta`, separating target vs judge usage) + `DataTable` with **Case Detail `Dialog size="lg"` / `Sheet`** to inspect full prompt, output, reference, and judge rationale instead of truncated `line-clamp-2`.

### 9.4 Home, Auth, Extensions, Observability & System (`platform-ops-domain`)
- **`/dashboard`**: `PageHeader` (`工作台概览` — E2E contract), `StatStrip` (`tabular-nums`, skeleton loading), 3-col quick-launch action strip (`开始 AI 对话`, `知识库问答`, `编排工作流`), and 2:1 flat hairline grid for `近期动态` (localized activity type tags) + `服务健康状态` (`StatusBadge` + skeleton).
- **`/login`**: Clean full-height neutral canvas (`bg-canvas`) with subtle top-right theme toggle, flat hairline auth card (`max-w-[400px]`), `<BrandMark />`, password visibility toggle, `InlineAlert` errors, responsive `SlideCaptcha`, `Button loading`. Preserves exact labels `用户名`, `密码`, `登录` for E2E.
- **`/profile`**: `PageShell width="reading"`, account summary header card (avatar + role badges + username/email), 2-col profile & password forms with clean feedback.
- **`/file`**, **`/tool`**, **`/plugin`**, **`/webhook`**, **`/mcp`**: Standardized `PageShell` + `PageToolbar` + `DataTable` + `ConfirmDialog` + `aria-label` on all icon buttons. Specific enhancements:
  - `FilePage`: Drag-and-drop upload dropzone + file-type badge.
  - `ToolPage` / `PluginPage`: Live JSON syntax validation feedback in monospace textarea + `Dialog size="lg"` for Plugin manifest import.
  - `WebhookPage`: One-click Copy trigger URL (`/api/webhook/trigger/{path}`), workflow `<Select>` picker instead of raw `targetId`, `StatusBadge` (never exposing Webhook Secret).
  - `McpPage`: `InlineAlert` clearly noting `stdio` MCP servers are not delegated by workflows; enabled `StatusBadge` column.
- **`/observability`**: Date quick-presets (`今日` / `近 7 天` / `近 30 天` / `全部`) + date inputs, `StatStrip` (`totalCalls.toLocaleString()`, explicit `InlineAlert` when `unknownCalls > 0`), lightweight **CSS horizontal proportion bars** in Model Ranking for quick cost/token visual scan, `StatusBadge`, `tabular-nums` everywhere.
- **`/monitor`**: `PageHeader` with last-updated timestamp & spinning refresh button, `StatStrip`, and clean hairline progress bars (`bg-primary` / `bg-warning` / `bg-danger` by threshold) for CPU/Memory gauges + service `StatusBadge`.
- **`/system/user`**, **`/system/model`**, **`/system/job`**: Admin-only tables with `ConfirmDialog`, full `aria-label` + `Tooltip` on Play/Power/Trash icons. Specific enhancements:
  - `SystemUserPage`: Role badge column + form validation.
  - `SystemModelPage`: Provider preset datalist + `InlineAlert` reminding that custom `API Base` and `API Key` must be configured together.
  - `SystemJobPage`: Cron preset chips (`每5分钟`, `每小时`, `每日零点`) + **render the existing `remark` form field** in the job dialog.

---

## 10. Responsive Breakpoints

| Breakpoint | Width | Shell & Page Adaptation |
|---|---:|---|
| **Mobile** | `<768px` | ProductRail & DomainNav hidden; Radix `Sheet` mobile drawer via header Menu button; `GlobalHeader` shows compact search icon; Chat/RAG Session Sidebar & Citation Inspector open as slide-over `Sheet`s; `DataTable` horizontal scroll; single-column card grids. |
| **Tablet** | `768px–1023px` (`md`) | `56px` ProductRail visible; **horizontal `40px` sub-nav tab strip** appears under `GlobalHeader` for multi-item domains; Chat/RAG Session Sidebar collapses to `Sheet`; 2-column card grids. |
| **Compact Desktop** | `1024px–1279px` (`lg`) | `56px` ProductRail + `212px` DomainNav (when multi-item); Chat/RAG Session Sidebar docked (`252px`), Citation Inspector opens via `Sheet`; Workflow left list collapsible. |
| **Wide Desktop** | `>=1280px` (`xl+`) | Full multi-pane desktop layouts: ProductRail + DomainNav + content (`max-w-[1200px]`/`1440px`), RAG 3-pane (Sidebar + Stream + Citation Inspector), Workflow 3-pane (List + React Flow + Inspector). |

---

## 11. Accessibility, Localization & E2E Preservation Contract

### 11.1 WCAG AA & Keyboard Standards
- Minimum `4.5:1` text contrast (≥3:1 for large text/UI boundaries) in **both Light and Dark modes**.
- Every icon-only button MUST have `aria-label` (and desktop `Tooltip`).
- Every form control MUST be associated with a visible `<label htmlFor>` (or `aria-label` on inline toolbar selects).
- Every modal, drawer, and command palette uses Radix Dialog primitives for focus trapping, `Escape` dismissal, and `aria-modal`.
- Interactive hover-revealed actions MUST also reveal on `:focus-within` (`group-focus-within:opacity-100`).
- Respect `prefers-reduced-motion: reduce` globally.

### 11.2 Chinese UI Language Contract
- Update `src/locales/__tests__/user-visible-language.spec.ts` to scan `.tsx` files (instead of dead `.vue` files) so the user-visible Chinese UI contract actively enforces quality.
- All operational status enums MUST pass through `localizeStatus()` via `<StatusBadge />`.
- Code block copy feedback MUST use Chinese (`复制` / `已复制` / `复制失败`).

### 11.3 Playwright E2E Selector Contract (Must Not Break)
Preserved labels, headings, placeholders, and accessible names verified by `e2e/workspace.spec.ts`:
- Login: `getByLabel('用户名')`, `getByLabel('密码')`, `getByRole('button', { name: '登录' })`
- Dashboard: text `'工作台概览'`
- Header Theme Toggle: `getByRole('button', { name: /切换主题/ })`
- CommandPalette: `Control+k`, `getByPlaceholder('搜索页面、功能或路由路径…')`, `getByRole('button', { name: /工作流编排/ })`
- Workflow: `getByRole('heading', { name: '工作流编排' })`, `getByRole('button', { name: '+ LLM' })`, `.react-flow__node`, `getByLabel('节点名称')`
- Admin Nav Link: `getByRole('link', { name: '系统' })` (hidden for non-admin users)

---

## 12. Explicitly Forbidden Anti-Patterns (Verification Checklist)

Any implementation PR or wave violating these rules fails design review:

1. **No Purple-on-Dark or Indigo Cliches**: Never reintroduce `#4f46e5`, `#6366f1`, `#a5b4fc`, or violet glow accents.
2. **No Generic AI Iconography**: Never use `<Sparkles />` as the brand logo or decorative page header badge.
3. **No Glassmorphism or Gratuitous Gradients**: No `backdrop-blur-*` on headers/cards/sidebars; no gradient button fills, gradient text headings, or rainbow borders.
4. **No Resting Drop-Shadow Soup**: Resting `Card`, `StatStrip`, `DataTable`, `ProductRail`, and chat messages MUST NOT carry drop shadows.
5. **No Card-on-Card Nesting**: Never nest bordered/shadowed cards inside another bordered card (especially RAG citations, Agent steps, Workflow panels).
6. **No Boxed Assistant Chat Bubbles**: Assistant Markdown responses render directly on the reading canvas for optimal code/table/prose scanning.
7. **No Native Browser Dialogs**: Zero `window.confirm()` or `window.prompt()` calls anywhere in `src/`.
8. **No Raw Palette Bypass**: Zero hardcoded Tailwind palette classes (`bg-zinc-*`, `text-slate-*`, `bg-black/40`, `text-white` on dark pastel tokens) in components or pages.
9. **No Unlabeled Controls or Hover-Only Traps**: Zero icon-only buttons without `aria-label`; zero `group-hover`-only controls missing `group-focus-within`.
10. **No Silent Query Failures or Fake Zeros**: Every `useQuery` surface handles `isError` with retry; `null` token usage / `tokenDelta` / cost ALWAYS displays `未采集`, never `0`.

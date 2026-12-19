# AI Workspace Design System (`DESIGN.md`)

> **Version**: 3.0 ("Architectural Cobalt Slate")
> **Scope**: `ai-workspace-web/` (React 19 + TypeScript + Vite 6 + Tailwind CSS v4 + Radix UI + TanStack Router/Query/Table + `@xyflow/react`)
> **Status**: Finalized v3.0 Design System & Implementation Contract for Global Frontend Redesign

---

## 1. Product Design Positioning & Core Principles

**AI Workspace** is a multi-module enterprise AI engineering workbench spanning **24 routes across 10 domains**: Dashboard, AI Chat, Knowledge Base (Bases, Documents, RAG Q&A), Memory Center, Prompt Center, Agent & Multi-Agent Teams, Visual Workflow DAG Studio, Evaluation (Datasets, Experiments, Reports), Extensions (Files, Tools, Plugins, Webhooks, MCP), Observability & System Monitor, and Admin (Users, Models, Jobs).

### Core Design Principles
1. **Precision Over Decoration**: Visual hierarchy comes from crisp `1px` structural hairlines, disciplined 3-tier surface stepping (`canvas` / `surface` / `surface-subtle`), and clear typography—never gradients, drop-shadow soup, or frosted glass.
2. **Dense Yet Calm**: Built for multi-hour engineering work. High information density in tables, inspectors, and DAG studios coexists with calm, unboxed editorial readability in Chat and RAG streams.
3. **Strict Semantic Color & Single Primary CTA**: Neutral cool-slate surfaces dominate 92%+ of the viewport. Restrained cobalt blue marks interactive intent (one primary solid CTA per viewport, active route indicator, focus ring). Emerald, amber, red, and sky are strictly reserved for operational status, telemetry, and typed node cues.
4. **Equal-Citizen Light & Dark Modes**: Both themes share identical structural hierarchy, hairline contrast, and WCAG AA (≥4.5:1) text legibility—including deep stepped dark surfaces (`#090C12` / `#121722` / `#161C28` / `#1A2130` / `#1E2738`), destructive buttons, inline code pills, syntax highlighting, Mermaid diagrams, and React Flow canvases + MiniMap.
5. **Accessible, Honest States**: Every interactive element exposes keyboard focus (`:focus-visible`), accessible names, smooth reduced-motion-aware overlays, and explicit loading, empty, error, and confirmation states—never native browser alerts, silent query failures, or fabricated zeros.

---

## 2. Design Exploration & Visual Reference Baselines (Verified MCP Records)

### 2.1 Google Stitch MCP (`StitchMCP`) — Visual Exploration & Core Screen Baselines
- **Project**: `AI Workspace — Global UI Redesign` (`projects/8746747648640319968`)
- **Project URL**: https://stitch.withgoogle.com/projects/8746747648640319968
- **Registered Design System Assets**:
  - **Light (Primary Winning System)**: `assets/8258c6016a9c42839208c10046e1e928` (`AI Workspace`, `LIGHT`, seed `#2563EB`, `INTER`)
  - **Dark (Primary Parity System)**: `assets/7697fb24082d4d59a1ae090d9d33ccda` (`Architectural Cobalt Slate`, `DARK`, seed `#2563EB`, `INTER`)
  - Exploration systems: `assets/001f44d9a93544c3a0b831409b0e9bf1` (`Warm Editorial Atelier`, `LIGHT`), `assets/7b08aca56cfd4bf498d44136737b4dc5` (`Monochrome Carbon Console`, `DARK`)

#### Direction Selection Matrix (8 Criteria, 40-Point Scale)

| Concept | Screen ID | Score | Outcome |
|---|---|---:|---|
| **Concept 1: Architectural Cobalt Slate** | `27e35c71ab844118a81dcffd0264d6d0` | **39.8 / 40** | **Selected Winner (v3.0 Primary System)** |
| **Concept 2: Warm Editorial Atelier** | `802aa8efbd25416ba0894665c06e781b` | 32.1 / 40 | Borrowed unboxed editorial AI prose (`max-w-[740px]`) & decluttered flat hairline RAG Citation Inspector |
| **Concept 3: Monochrome Carbon Console** | `e6cb01c57e694120a5910a1d1003de7b` | 34.0 / 40 | Borrowed de-monotonized Dashboard ledger, connected `SegmentedControl`, & deeper `#090C12` dark canvas stepping |

#### Verified Final Core Screens (5 Screens + 3 Concepts = 8 Screens Total)
1. **Screen A (Light) — Dashboard Workbench**: `3c59bc06abc6428a9d70a21a6cf65fa6`
2. **Screen B (Light) — AI Chat Split Workspace**: `e0fda8fd2387483c8c4a672cacbbf774`
3. **Screen C (Dark) — Knowledge RAG 3-Pane Split Workspace**: `00d4a412769c49ebac052485151d746d`
4. **Screen D (Light) — Workflow DAG Studio**: `020ccceadde749ceb101b36d2a2a7385`
5. **Screen E (Dark) — Observability & Telemetry Console**: `28f038139c234ad185e1de6c16133d74`

### 2.2 Figma MCP (`figma_figma`) — Live Design System & Component Library
- **File Title**: `AI Workspace — Design System & UI Finalization`
- **File Key**: `CMpOphUWVt8HrSWdVCj6xu`
- **Figma URL**: https://www.figma.com/design/CMpOphUWVt8HrSWdVCj6xu
- **Live Variables (123 Verified Variables across 4 Starter-mode Collections)**:
  - `Primitives` (`VariableCollectionId:4:4`, 46 variables, `scopes: []`)
  - `Semantic / Light` (`VariableCollectionId:4:51`, 29 variables, aliased to `Primitives`, `WEB` `var(--c-*)` code syntax)
  - `Semantic / Dark` (`VariableCollectionId:4:52`, 29 variables, aliased to `Primitives`, `WEB` `var(--c-*)` code syntax)
  - `Layout & Radii` (`VariableCollectionId:4:111`, 19 variables: spacing, radii, shell dimensions)
- **Live Styles**: **8 Text Styles** (`Display / KPI Metric` through `Mono / Code & Telemetry`) and **3 Effect Styles** (`Elevation / Level 1 Popover`, `Elevation / Level 2 Dialog`, `Focus Ring / Primary`).
- **Completed & Screenshot-Verified Pages**:
  - **Page 1 (`01 · Foundations & Tokens`)**: Board `5:2` — https://www.figma.com/design/CMpOphUWVt8HrSWdVCj6xu?node-id=5-2
  - **Page 2 (`02 · Components & Variants`)**: Board `02A` (`8:2`, https://www.figma.com/design/CMpOphUWVt8HrSWdVCj6xu?node-id=8-2) & Board `02B` (`10:2`, https://www.figma.com/design/CMpOphUWVt8HrSWdVCj6xu?node-id=10-2) — 87 components/variants across 11 ComponentSets + 7 Pattern Components.
- **Honest Starter Plan Capability & Quota Record**:
  - **Variable Mode Cap**: Calling `collection.addMode('Dark')` on Figma Starter returns the verbatim error `in addMode: Limited to 1 modes only`. Semantic colors are therefore modeled cleanly as two parallel 1-mode collections (`Semantic / Light` and `Semantic / Dark`), both aliased to `Primitives`.
  - **MCP Tool Call Limit Before Page 3**: Page 3 (`03 · Screens — Core Flows (Light & Dark)`, `node-id=4-3`) was created, and Page 2 Dark-subrow fill cleanup + Page 3 frame generation paused when `figma_figma/use_figma` returned the verbatim Starter plan rate limit error:
    > `You've reached the Figma MCP tool call limit on the Starter plan. Upgrade your plan for more tool calls: https://www.figma.com/files/team/1704188068087800173/all-projects?upgrade=mcp_rate_limit_paywall Use the whoami tool for more plan details. Learn more: https://developers.figma.com/docs/figma-mcp-server/rate-limits-access/`
  - All 5 core screens remain visually verified in Google Stitch (`projects/8746747648640319968`) alongside the live Figma Foundations & Components pages.

---

## 3. Visual Language & Color Token System

All colors live as CSS custom properties in `ai-workspace-web/src/styles/global.css` (`:root` and `.dark`) and are exposed to Tailwind CSS v4 via `@theme`. **Business pages and UI primitives MUST consume semantic tokens only**—never raw Tailwind palette classes (`zinc-*`, `violet-*`, `indigo-*`, `slate-*`, `black/40`) for chrome or surfaces.

### 3.1 Core Semantic Palette (v3.0 Light & Deep Stepped Dark Parity)

| CSS Variable | Tailwind Utility | Light (`:root`) | Dark (`.dark`) | Usage & WCAG AA Guarantee |
|---|---|---:|---:|---|
| `--c-canvas` | `bg-canvas` | `#F8FAFC` | `#090C12` | Root app backdrop, Dashboard canvas, Chat/RAG reading thread, React Flow canvas |
| `--c-surface` | `bg-surface` | `#FFFFFF` | `#121722` | GlobalHeader, DomainNav, SessionSidebar, Inspector, Cards, DataTable, Composer, Workflow Nodes |
| `--c-surface-subtle` | `bg-surface-subtle` | `#F1F5F9` | `#161C28` | ProductRail, Table Header (`thead`), `SegmentedControl` track, Code block header, Sunken wells, User chat pill |
| `--c-surface-raised` | `bg-surface-raised` | `#FFFFFF` | `#1A2130` | Active `SegmentedControl` thumb, Inline code pills (dark), Dialogs, Popovers, CommandPalette |
| `--c-surface-hover` | `bg-surface-hover` | `#EEF2F6` | `#1E2738` | Hover state for list rows, ghost buttons, menu items, inline code pills (light) |
| `--c-overlay` | `bg-overlay` | `rgb(15 23 42 / 0.42)` | `rgb(2 6 14 / 0.72)` | Modal/drawer/palette backdrop (replaces hardcoded `bg-black/40\|45\|60`) |
| `--c-line` | `border-line` | `#E2E8F0` | `#232B3A` | Primary `1px` structural hairline border & dividers |
| `--c-line-strong` | `border-line-strong` | `#CBD5E1` | `#334155` | Hover borders, form control hover, `<kbd>` keycaps, scrollbars |
| `--c-ink` | `text-ink` | `#0F172A` | `#F1F5F9` | Primary headings, body text, KPI values, table primary cells (≥14:1 contrast) |
| `--c-ink-secondary` | `text-ink-secondary` | `#475569` | `#94A3B8` | Secondary descriptions, form labels, prose quotes (≥6.3:1 contrast) |
| `--c-ink-muted` | `text-ink-muted` | `#52627A` | `#7D8DA6` | Metadata, timestamps, table headers, provenance metadata, placeholders (≥4.6:1 AA) |
| `--c-primary` | `bg-primary` | `#2563EB` | `#2563EB` | Solid primary CTA fill, `2px` active indicator bar, active tab underline (`#FFF` fg = **5.17:1 AA**) |
| `--c-primary-hover` | `bg-primary-hover` | `#1D4ED8` | `#1D4ED8` | Primary button hover (`#FFF` fg = **6.70:1 AA** in both modes) |
| `--c-primary-fg` | `text-primary-fg` | `#FFFFFF` | `#FFFFFF` | Text/icon on solid `--c-primary` |
| `--c-primary-text` | `text-primary-text` | `#2563EB` | `#60A5FA` | Text links, inline citation numbers `[1]`, interactive cobalt accents (≥5.1:1 light, ≥7.1:1 dark) |
| `--c-accent` | `bg-accent` | `#EFF6FF` | `rgb(59 130 246 / 0.14)` | Active nav item, selected list/session row, toggled filter pill |
| `--c-accent-fg` | `text-accent-fg` | `#1D4ED8` | `#93C5FD` | Foreground on `--c-accent` |
| `--c-focus-ring` | `ring-focus` | `#2563EB` | `#60A5FA` | Keyboard `:focus-visible` `2px` ring |

### 3.2 Semantic Status & Destructive Tokens (WCAG AA)

| CSS Variable | Light | Dark | Usage |
|---|---:|---:|---|
| `--c-success` | `#047857` | `#34D399` | Text/icon/dot for `UP`, `SUCCEEDED`, `SUCCESS`, `DONE`, `APPROVED`, `已引用`, HTTP node top bar |
| `--c-success-bg` | `#ECFDF5` | `rgb(16 185 129 / 0.14)` | Subtle badge/alert surface |
| `--c-warning` | `#B45309` | `#FBBF24` | Text/icon/dot for `WAITING`, `APPROVAL_REQUIRED`, `PENDING`, `UNKNOWN`, `限流中`, Approval node top bar |
| `--c-warning-bg` | `#FFFBEB` | `rgb(245 158 11 / 0.14)` | Subtle badge/alert surface |
| `--c-danger` | `#B91C1C` | `#F87171` | Error text, danger ghost/outline buttons, `FAILED`/`DOWN`/`REJECTED` badges |
| `--c-danger-bg` | `#FEF2F2` | `rgb(239 68 68 / 0.14)` | Error alert & danger badge surface |
| `--c-danger-solid` | `#DC2626` | `#DC2626` | Solid destructive button fill (`#FFFFFF` fg = **4.83:1 AA** in both modes) |
| `--c-danger-solid-hover` | `#B91C1C` | `#B91C1C` | Solid destructive button hover (`#FFFFFF` fg = **6.47:1 AA** in both modes) |
| `--c-danger-fg` | `#FFFFFF` | `#FFFFFF` | Foreground on `--c-danger-solid` |
| `--c-info` | `#0369A1` | `#38BDF8` | `RUNNING`, `PROCESSING`, `DISPATCHING`, informational alerts, RAG node top bar |
| `--c-info-bg` | `#F0F9FF` | `rgb(14 165 233 / 0.14)` | Info badge/alert surface |

### 3.3 Inline Code Pills, Code Blocks (`hljs`), Scrollbars & `@xyflow/react` Theming
- **Inline Code Pills (`.prose :not(pre) > code`)**: Suppress Tailwind Typography raw backticks (`::before` / `::after` `content: none`). Render as crisp monospaced pills with `background: var(--c-surface-hover)` (light) / `var(--c-surface-raised)` (dark), `border: 1px solid var(--c-line)`, `border-radius: var(--radius-xs)` (`4px`), `padding: 0.125rem 0.375rem`, `font-family: var(--font-mono)`, `font-size: 0.875em`.
- **Code Blocks (`.prose .code-block`)**: Container uses `border-color: var(--c-line)`, `background: var(--c-surface)` (light) / `var(--c-surface-subtle)` (dark), toolbar uses `background: var(--c-surface-subtle)` / `var(--c-surface-raised)` (dark) + `border-bottom: 1px solid var(--c-line)`. Copy text uses Chinese (`复制` → `已复制` / `复制失败`). Syntax colors use `--hl-*` AA tokens.
- **Scrollbars**: Thumb uses `var(--c-line-strong)` (hover `var(--c-ink-muted)`), track transparent.
- **React Flow (`@xyflow/react`)**: Full Light & Dark token overrides on `.react-flow`, including full MiniMap variables:
  - `--xy-background-color: var(--c-canvas)`
  - `--xy-background-pattern-dots-color: var(--c-line-strong)`
  - `--xy-node-background-color: var(--c-surface)` / `--xy-node-color: var(--c-ink)`
  - `--xy-node-border-default: 1px solid var(--c-line)` / `--xy-node-border-selected: 1.5px solid var(--c-primary)`
  - `--xy-edge-stroke-default: var(--c-ink-muted)` / `--xy-edge-stroke-selected: var(--c-primary)`
  - `--xy-controls-button-background-color: var(--c-surface)` / `--xy-controls-button-background-color-hover: var(--c-surface-hover)` / `--xy-controls-button-color: var(--c-ink)` / `--xy-controls-button-border-color: var(--c-line)`
  - `--xy-minimap-background-color: var(--c-surface)`
  - `--xy-minimap-mask-background-color: var(--c-overlay)`
  - `--xy-minimap-mask-stroke-color: var(--c-primary)`
  - `--xy-minimap-node-color: var(--c-surface-subtle)` / `--xy-minimap-node-background-color: var(--c-surface-subtle)` / `--xy-minimap-node-stroke-color: var(--c-line-strong)`

---

## 4. Typography Scale, Font Stacks & Tabular Precision

### 4.1 Font Stacks (Registered in `@theme`)
- **`--font-sans`**: `'Inter', -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', 'Noto Sans SC', sans-serif`
- **`--font-mono`**: `'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`
- Keep system fallback instant (zero render-blocking third-party CDN dependencies in offline/intranet deployments; use `text-rendering: optimizeLegibility` and `-webkit-font-smoothing: antialiased`).

### 4.2 Type Scale (No Oversized Hero Headings)

| Role | Size / Line Height | Weight | Tracking | Class Pattern |
|---|---:|---:|---|---|
| **KPI Metric Value** | `24px / 30px` | `600` | `-0.02em` | `text-2xl font-semibold leading-[30px] tracking-tight tabular-nums text-ink` |
| **Page Title (`h1`)** | `18px / 24px` | `600` | `-0.015em` | `text-lg font-semibold leading-6 tracking-tight text-ink` |
| **Section / Panel / Dialog Title** | `14px / 20px` | `600` | `-0.01em` | `text-sm font-semibold tracking-tight text-ink` |
| **Chat / RAG Markdown Prose** | `14px / 24px` | `400` | `0` | `text-sm leading-6` (`max-w-[740px]`) |
| **UI Control / Table Cell / Nav Item** | `13px / 20px` | `400–500` | `0` | `text-[13px] leading-5 text-ink` |
| **Compact Label / Table Header / Sub-Tab** | `12px / 16px` | `500` | `0` | `text-xs font-medium` (`whitespace-nowrap` on short badges/headers) |
| **Micro Meta / Keycap / Provenance / Code** | `11px–12px / 16px` | `400–500` | `0.01em` | `font-mono text-xs tabular-nums` |

### 4.3 Tabular Numerals Rule
Apply `tabular-nums` unconditionally to all `StatStrip` KPIs, token counts, costs (`$0.0042`), latencies (`ms`), percentages, retry counts, numeric table columns, and pagination counters. Missing token/cost telemetry (`null` / `undefined`) MUST render `未采集` via `formatTokenCount()` (`src/utils/format.ts`), never `0`.

---

## 5. Spacing, Border Radius, Elevation & Motion

### 5.1 Spacing (4px Base Grid)
- Micro gap (icon ↔ label, inline badges): `4px` (`gap-1`) or `6px` (`gap-1.5`)
- Control group / toolbar / form actions: `8px` (`gap-2`)
- Card / Inspector internal padding: `16px` (`p-4`), compact header `px-4 py-3`
- Page shell rhythm: `p-4 md:p-5` (`16px` mobile / `20px` desktop), section gap `gap-5` (`20px`), grid gap `gap-4` (`16px`)

### 5.2 Border Radius Tokens
| Token | Value | Usage |
|---|---:|---|
| `--radius-xs` | `4px` | Inline code pills, progress bar tracks |
| `--radius-sm` | `6px` | `StatusBadge`, `SegmentedControl` active thumb, compact icon buttons, `<kbd>`, code copy button, DAG handles |
| `--radius-control` | `8px` | Buttons, Inputs, Selects, Textareas, `SegmentedControl` track, Tabs, Nav items, user chat pill |
| `--radius-panel` | `10px` | Cards, StatStrip tiles, DataTable shell, Composer frame, RAG source items, Workflow nodes |
| `--radius-dialog` | `12px` | Dialogs, CommandPalette, Drawers/Sheets |

### 5.3 Hairline-First Elevation Rules
- **Level 0 (Resting Chrome & Content)**: `box-shadow: none`. Separation is achieved exclusively with `1px solid var(--c-line)` and surface stepping (`canvas` → `surface` → `surface-subtle`). Applies to `ProductRail`, `DomainNav`, `GlobalHeader`, `Card`, `StatStrip`, `DataTable`, `SegmentedControl`, chat messages, and inline panels.
- **Level 1 (Popovers / Menus / Tooltips)**: `--shadow-popover`: Light `0 4px 16px -4px rgb(15 23 42 / 0.10), 0 1px 3px rgb(15 23 42 / 0.06)` / Dark `0 8px 24px -4px rgb(0 0 0 / 0.50)`.
- **Level 2 (Dialogs / CommandPalette / Sheets)**: `--shadow-dialog`: Light `0 16px 40px -12px rgb(15 23 42 / 0.18), 0 2px 6px rgb(15 23 42 / 0.06)` / Dark `0 24px 56px -12px rgb(0 0 0 / 0.65)`.
- **Zero Glassmorphism**: `GlobalHeader`, sidebars, and cards use **100% opaque solid surfaces** (no `backdrop-blur-*`). Backdrop dimming (`bg-overlay`) is permitted only behind modal overlays.

### 5.4 Motion Tokens
- `--duration-fast: 140ms` (hover, border color, focus, icon swap, overlay fade)
- `--duration-standard: 180ms` (dialog entrance, sheet slide-in, command palette, tab indicator)
- `--ease-standard: cubic-bezier(0.22, 1, 0.36, 1)`
- Motion for React 15.0.3 drives shared selection indicators in ProductRail, desktop DomainNav and SegmentedControl. Use a group-specific layoutId, 180ms standard easing and a static indicator under reduced motion.
- Explicit CSS transition properties only (never `transition-all`).
- Dialogs and Sheets apply `.ui-overlay-enter`, `.ui-dialog-enter`, `.ui-sheet-enter-left`, and `.ui-sheet-enter-right`; `@media (prefers-reduced-motion: reduce)` collapses all animations/transitions to `0.01ms`.

---

## 6. Global Application Shell & Navigation Architecture

`src/styles/design.ts` is the **single runtime source of truth** imported by `AppLayout.tsx`, `PageShell`, and split workspaces:

```ts
export const appShell = {
  rail: 'w-[56px]',
  domainNav: 'w-[212px]',
  topbar: 'h-12',                 // 48px
  subNavBar: 'h-10',              // 40px tablet md-only sub-nav
  sessionSidebar: 'w-[252px]',
  workflowSidebar: 'w-[228px]',
  inspectorPanel: 'w-[320px]',
} as const

export const pageWidths = {
  reading: 'max-w-[920px]',
  content: 'max-w-[1200px]',
  wide: 'max-w-[1440px]',
  full: 'max-w-none',
} as const
```

### 6.1 Brand Mark (`BrandMark.tsx`)
Dedicated geometric 4-cell SVG monogram (`28×28` in rail, `36×36` on Login) — zero `<Sparkles />` clichés.

### 6.2 Desktop ProductRail (`md+`, `w-[56px]`)
- Surface: `bg-surface-subtle border-r border-line` (zero drop shadow).
- Top: `<BrandMark />` linking to `/dashboard`.
- Middle: Primary workspace domains (`gap-1`, `36×36` rounded-`8px` links with Radix `Tooltip` and `aria-label={domain.label}`). Active state: `bg-accent text-accent-fg` + `2px` cobalt indicator bar.
- Bottom Utility Anchor: Admin `系统` domain anchors cleanly at the bottom above a `1px` hairline divider (`mt-auto border-t border-line pt-2`) while preserving visibility/RBAC and `getByRole('link', { name: '系统' })`.

### 6.3 Secondary DomainNav, Inline Split-View Sub-Tabs & Tablet Strip
- **Standard Multi-Route Desktop (`lg+`)**: Vertical `w-[212px] border-r border-line bg-surface` sidebar.
- **Full-Height Split Workspace Override (`/knowledge/rag` on `lg+`)**: Replaces the `212px` left `DomainNav` with compact inline domain sub-tabs (`知识库 | 文档管理 | 知识库问答`) inside `GlobalHeader`, reclaiming `212px` of reading and Citation Inspector width (eliminating triple left-panel crush).
- **Tablet (`md`, `768px–1023px`)**: Horizontal `40px` sub-nav strip beneath `GlobalHeader` for all multi-route domains.
- **Mobile (`<768px`)**: Radix `Sheet` (`side="left"`) opened via header `<Menu />`. Chat/RAG session sidebars use `<PanelLeft />` (`aria-label="展开会话列表"`) so two hamburger icons never stack vertically.

### 6.4 GlobalHeader (`h-12` / `48px`, Solid Surface)
- Solid `bg-surface border-b border-line` (zero `backdrop-blur`).
- On `/workflow`, renders compact context breadcrumb (`AI Workspace / 工作流`) so the consolidated `48px` Workflow Studio Header owns the single authoritative `<h1>工作流编排</h1>` without duplicating the title twice.
- Right utilities: `CommandPalette` (`⌘K`), Theme cycle button (`/切换主题/`), Account dropdown (`个人信息`, `退出登录`).

---

## 7. Shared Component Library, Utilities & Hooks (`src/components/`, `src/utils/`, `src/hooks/`)

All shared UI primitives export from `src/components/ui/index.ts`.

### 7.1 Core UI Primitives (v3.0 Upgrades)

| Component | Key v3.0 Behavior & Variants |
|---|---|
| **`SegmentedControl`** | **New v3.0 primitive** (`src/components/ui/segmented-control.tsx`): Connected pill-on-track segmented toggle (`bg-surface-subtle border border-line p-0.5` track + raised flat `bg-surface-raised border-line` active pill). Props: `options: ReadonlyArray<{ value: T; label: string; count?: number }>`, `value: T`, `onValueChange: (v: T) => void`, `size?: 'sm' \| 'md'`, `ariaLabel?: string`, `className?: string`. Full `role="radiogroup"` / `role="radio"` / `aria-checked` + Arrow/Home/End keyboard navigation. Used in Observability date presets (`今日 \| 近 7 天 \| 近 30 天 \| 全部`) and SessionSidebar (`全部 \| 已收藏`). |
| **`Button`** | Strict **single primary CTA per viewport rule**: solid cobalt `variant="default"` is reserved for primary page/section creation actions (`+ 新建对话`, `+ 新建 Agent`, `+ 新建工作流`); card-level actions (`运行`) use `variant="outline"` or `variant="secondary"`. Destructive solid uses `--c-danger-solid` / `--c-danger-fg` (4.83:1 AA). Supports `loading?: boolean`. |
| **`StatusBadge`** | Enforces `whitespace-nowrap shrink-0` so status labels (`限流中`, `等待审批`, `已完成`) never wrap mid-word. Maps backend enums through `localizeStatus()`. |
| **`StatStrip`** | Flat hairline tiles (`border-line bg-surface rounded-[var(--radius-panel)]`). **Adaptive grid columns**: adjusts desktop columns to `items.length` (`1 -> grid-cols-1`, `2 -> sm:grid-cols-2`, `3 -> sm:grid-cols-3`, `4+ -> sm:grid-cols-2 lg:grid-cols-4`, bounded by optional `columns`) so sparse KPI lists never leave trailing empty grid voids. |
| **`Dialog` & `Sheet`** | `DialogContent` supports `size?: 'sm' \| 'md' \| 'lg' \| 'xl' \| 'full'`, `showClose?: boolean` (default `true`), and `preventOutsideClose?: boolean` (blocks Escape & outside pointer dismissal for mandatory flows like `ForcePasswordChangeModal`). Both `Dialog` and `Sheet` apply smooth entrance animations (`.ui-overlay-enter`, `.ui-dialog-enter`, `.ui-sheet-enter-left/right`) respecting `prefers-reduced-motion`. |
| **`MarkdownView`** | Passes inline caret HTML (`<span class="streaming-caret streaming-caret--blink" aria-hidden="true"></span>`) into `renderMarkdown(content, caretHtml)` via `CARET_SENTINEL` so the streaming caret sits inline at the end of prose instead of dropping onto a new line. DOMPurify sanitizes Markdown before trusted caret injection; closing code fences are safely separated before caret insertion. |
| **`DataTable` / `ConfirmDialog` / `PromptDialog` / `EmptyState` / `ErrorState` / `InlineAlert` / `FormField` / `PageToolbar` / `Tabs` / `Tooltip` / `Skeleton`** | Flat hairline framing, semantic tokens, full ARIA semantics, `tabular-nums` telemetry, Chinese copy. |

### 7.2 Shared Utilities & Hooks
- **`src/utils/format.ts`**: Canonical `formatFileSize`, `formatTime`, `formatTokenCount` (`null`/`undefined`/`NaN` → `'未采集'`), and `getErrorMessage` (via `localizeRequestError`).
- **`src/hooks/useDebouncedValue.ts`**: `useDebouncedValue<T>(value: T, delayMs = 250): T` for server-backed search inputs.

---

## 8. The 9 Canonical Interactive & Page States

Every component and page MUST honor all 9 states explicitly:
1. **Default**: Clean `1px` `border-line`, resting surface (`bg-canvas` / `bg-surface` / `bg-surface-subtle`), zero drop-shadow, crisp contrast.
2. **Hover**: `140ms` (`--duration-fast`) transition to `bg-surface-hover`, `border-line-strong`, or `bg-primary-hover`.
3. **Focus**: Keyboard-only `:focus-visible`: `2px solid var(--c-focus-ring)` with `2px` offset. Hover-revealed row actions MUST also reveal on `group-focus-within:opacity-100` and touch devices (`[@media(hover:none)]:opacity-100`).
4. **Active / Selected**: Buttons `active:translate-y-[0.5px]`; selected rows `bg-accent text-accent-fg` + optional `2px` left `bg-primary` bar; toggle chips `aria-pressed="true"`.
5. **Disabled**: `opacity-45 cursor-not-allowed pointer-events-none`.
6. **Loading**: `Button loading` spinner + `aria-busy="true"`; `Skeleton` geometry matching final layout; inline streaming caret via `CARET_SENTINEL`.
7. **Empty**: Structured `EmptyState` with icon, concise title/guidance, and primary next step.
8. **Error**: Query errors render `ErrorState` with `重试`; mutation errors avoid duplicate toasts (respecting Axios `silent: true` vs interceptor); invalid inputs set `aria-invalid="true"`.
9. **Success**: `toast.success(...)`, inline copy confirmation (`复制` → `已复制`), and `StatusBadge`.

---

## 9. Page Layout Specifications (All 24 Routes — v3.0 Refinements)

### 9.1 Conversational Split Workspaces (`src/features/conversation/`)
- **Strict 3-Tier Surface Stepping**: `MessageThread` sits on `bg-canvas` (`#F8FAFC` / `#090C12`) to contrast cleanly with `bg-surface` (`#FFFFFF` / `#121722`) `ConversationHeader`, `SessionSidebar`, `RagCitationInspector`, and `ConversationComposer`.
- **SessionSidebar (`w-[252px]`)**: Connected `SegmentedControl` filter (`全部 | 已收藏`), search input, zero hover layout-jump (anchored actions without collapsing title width), touch-visible actions, and `<PanelLeft />` toggle on `<lg`.
- **Unboxed Editorial Prose & Sticky Auto-Scroll**: Assistant Markdown prose (`max-w-[740px]`) renders directly on `bg-canvas` with crisp inline code pills and inline streaming caret. Auto-scroll respects user scroll-up with a floating `回到底部` button.
- **Decluttered RAG Citation Inspector (`w-[320px]` on `xl+`, `Sheet` on `<xl`)**: Replaces stacked multi-badge clutter with `[1] filename.pdf` + single emerald `StatusBadge` (`已引用`) + ONE crisp monospaced provenance line (`PDF · 第 14 页 · 偏移 1820–2140 · 章节标题`) + clean excerpt + ASCII relation arrows (`src -> pred -> dst`). Preserves all required provenance fields (`file_name`, `page_no`, `sheet_name`, `section_title`, `start_offset`/`end_offset`, `quote`, `source_kind`, `entities`, `cited`).

### 9.2 Full-Bleed Workflow Studio & Agent Workbench (`src/features/workflow/`, `src/features/agent/`)
- **Consolidated `48px` Workflow Studio Header**: Single `<h1>工作流编排</h1>` + underline `Tabs` (`画布编排 | 运行记录 | 待审批 (N)`) + `+ 新建工作流`. No duplicate title in `GlobalHeader`.
- **Non-Wrapping Canvas Toolbar & Full Themeable MiniMap**: Every toolbar action and node palette chip (`+ LLM`, `+ RAG`, `+ Agent`, `+ AST 表达式`, `+ 条件`, `+ 审批`, `+ HTTP`) enforces `whitespace-nowrap`. Left workflow list uses `appShell.workflowSidebar` (`w-[228px]`, collapsible); right inspector uses `appShell.inspectorPanel` (`w-[320px]`) on `lg+` and opens as a slide-over `Sheet` on `<lg`.
- **Agent & Team Workbench**: Extracted into `src/features/agent/`. Strictly obeys the single primary CTA rule (`+ 新建 Agent` solid cobalt; card-level `运行` uses `variant="outline"`).

### 9.3 Dashboard, Observability, Knowledge, Evaluation, Extensions & System
- **Dashboard (`/dashboard`)**: Adaptive `StatStrip`, lightweight hairline quick-launch strip (`AI 对话 →  知识库问答 →  编排工作流 →`), badge-free `近期动态` hairline ledger with plain typographic metadata, and monospaced `服务健康状态` list with emerald dots.
- **Observability (`/observability`)**: Connected `SegmentedControl` for date presets (`今日 | 近 7 天 | 近 30 天 | 全部`), `StatStrip` + `InlineAlert` for `unknownCalls > 0`, CSS proportion bars, `whitespace-nowrap` `StatusBadge` & numeric headers, tab-gated queries.
- **DataTable Pages**: Memoized `ColumnDef[]`, `useDebouncedValue` on server search inputs, `FormField` labels, `ConfirmDialog`, `<Braces />`/`<Code2 />` for JSON formatting (no `<Wand2 />`), and `transition-[width]` on progress bars.

---

## 10. Responsive Breakpoints

| Breakpoint | Width | Shell & Page Adaptation |
|---|---:|---|
| **Mobile** | `<768px` | ProductRail & DomainNav hidden → Radix `Sheet` via `<Menu />`; Chat/RAG sidebar opens via `<PanelLeft />` `Sheet`; Citation & Workflow Inspectors open via `Sheet`; `DataTable` scrolls horizontally. |
| **Tablet** | `768px–1023px` (`md`) | `56px` ProductRail + `40px` horizontal sub-nav strip below `GlobalHeader`; Chat/RAG/Workflow sidebars & inspectors collapse to `Sheet`. |
| **Compact Desktop** | `1024px–1279px` (`lg`) | `56px` ProductRail + `212px` DomainNav (inline header sub-tabs on `/knowledge/rag`); docked SessionSidebar (`252px`) / collapsible WorkflowSidebar (`228px`); RAG Citation Inspector opens via `Sheet`. |
| **Wide Desktop** | `>=1280px` (`xl+`) | Full multi-pane workspaces: 3-pane RAG (with inline header sub-tabs reclaiming 212px), 3-pane Workflow Studio, `max-w-[1200px]`/`1440px` content shells. |

---

## 11. Accessibility, Localization & E2E Preservation Contract

- **WCAG AA & Keyboard**: ≥4.5:1 text contrast in Light and Dark modes; `aria-label` + `Tooltip` on icon buttons; `<label htmlFor>` via `FormField`; Radix focus trapping & Escape handling; `prefers-reduced-motion: reduce`.
- **Chinese UI Contract**: Enforced by `pnpm run test:language` (`src/locales/__tests__/user-visible-language.spec.ts`), `StatusBadge` / `localizeStatus()`, and localized code copy (`复制` / `已复制` / `复制失败`).
- **Playwright E2E Selector Contract (Preserved 100%)**:
  - Login: `getByLabel('用户名')`, `getByLabel('密码')`, `getByRole('button', { name: '登录' })`
  - Dashboard: `'工作台概览'`
  - Theme Toggle: `getByRole('button', { name: /切换主题/ })`
  - CommandPalette: `Control+k`, `getByPlaceholder('搜索页面、功能或路由路径…')`, `getByRole('button', { name: /工作流编排/ })`
  - Workflow: `getByRole('heading', { name: '工作流编排' })`, `getByRole('button', { name: '+ LLM' })`, `.react-flow__node`, `getByLabel('节点名称')`
  - Admin Nav: `getByRole('link', { name: '系统' })` (hidden for non-admin)

---

## 12. Explicitly Forbidden Anti-Patterns (Verification Checklist)

1. **No Purple-on-Dark or Indigo Clichés**: Never introduce `#4f46e5`, `#6366f1`, `#a5b4fc`, or violet glow accents.
2. **No Generic AI Iconography**: Never use `<Sparkles />` as brand logo or `<Wand2 />` for JSON formatting.
3. **No Glassmorphism or Gratuitous Gradients**: Zero `backdrop-blur-*` on headers/cards/sidebars; zero gradient fills or rainbow borders.
4. **No Resting Drop-Shadow Soup**: Resting `Card`, `StatStrip`, `DataTable`, `SegmentedControl`, `ProductRail`, and chat messages carry zero drop shadows.
5. **No Competing Solid Primary CTAs**: One solid cobalt primary CTA per viewport; card-level actions use `outline`/`secondary`.
6. **No Boxed Assistant Chat Bubbles or Raw Backticks**: Assistant prose renders directly on `bg-canvas` with crisp border-framed inline code pills and zero `::before`/`::after` backticks.
7. **No Native Browser Dialogs**: Zero `window.confirm()` or `window.prompt()` calls in `src/`.
8. **No Raw Palette Bypass**: Zero hardcoded Tailwind palette classes (`bg-zinc-*`, `text-slate-*`, `bg-black/40`) in components or pages.
9. **No Unlabeled Controls, Hover-Only Traps, or `transition-all`**: Always pair hover reveals with `group-focus-within` and touch fallback; animate explicit properties only.
10. **No Silent Query Failures or Fake Zeros**: Every `useQuery` handles `isError` with retry; missing token/cost telemetry ALWAYS renders `未采集`, never `0`.

/**
 * v3.0 "Architectural Cobalt Slate" 设计系统 TypeScript 契约。
 * AppLayout、PageShell 与分栏工作台统一消费这些尺寸常量，确保壳层与页面宽度零漂移。
 */
export const designTokens = {
  canvas: 'var(--c-canvas)',
  surface: 'var(--c-surface)',
  surfaceSubtle: 'var(--c-surface-subtle)',
  surfaceRaised: 'var(--c-surface-raised)',
  surfaceHover: 'var(--c-surface-hover)',
  overlay: 'var(--c-overlay)',
  focusRing: 'var(--c-focus-ring)',
  motionReduce: '(prefers-reduced-motion: reduce)',
} as const

export const pageWidths = {
  reading: 'max-w-[920px]',
  content: 'max-w-[1200px]',
  wide: 'max-w-[1440px]',
  full: 'max-w-none',
} as const

export type PageWidth = keyof typeof pageWidths

export const appShell = {
  rail: 'w-[56px]',
  domainNav: 'w-[212px]',
  topbar: 'h-12',
  subNavBar: 'h-10',
  sessionSidebar: 'w-[252px]',
  workflowSidebar: 'w-[228px]',
  inspectorPanel: 'w-[320px]',
} as const

export const workspaceDensity = {
  compact: 'gap-4',
  comfortable: 'gap-5',
} as const

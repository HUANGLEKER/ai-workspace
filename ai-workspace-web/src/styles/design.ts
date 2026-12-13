/**
 * 设计系统的 TypeScript 契约：布局原语使用这些常量，颜色仍由 CSS Token
 * 驱动，以便主题切换不进入业务组件。
 */
export const designTokens = {
  canvas: 'var(--c-canvas)',
  surface: 'var(--surface-base)',
  surfaceRaised: 'var(--surface-raised)',
  surfaceSunken: 'var(--surface-sunken)',
  focusRing: 'var(--focus-ring)',
  motionReduce: '(prefers-reduced-motion: reduce)',
} as const

export const pageWidths = {
  reading: 'max-w-[960px]',
  content: 'max-w-[1180px]',
  wide: 'max-w-[1600px]',
  full: 'max-w-none',
} as const

export const appShell = {
  rail: { desktop: 'w-[76px]', compact: 'w-[64px]' },
  topbar: 'h-[72px]',
  contextPanel: { desktop: 'w-[380px]', responsive: 'w-full sm:w-[380px]', wide: 'w-[440px]' },
} as const

export const workspaceDensity = {
  compact: 'gap-4',
  comfortable: 'gap-6',
} as const

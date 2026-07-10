/**
 * 设计系统的 TypeScript 契约：布局原语使用这些常量，颜色仍由 CSS Token
 * 驱动，以便主题切换不进入业务组件。
 */
export const designTokens = {
  surface: 'var(--surface-base)',
  focusRing: 'var(--focus-ring)',
  motionReduce: '(prefers-reduced-motion: reduce)'
} as const

export const pageWidths = {
  content: 'max-w-[1080px]',
  wide: 'max-w-[1440px]',
  full: 'max-w-none'
} as const

export const appShell = {
  sidebar: { expanded: 'w-[264px]', collapsed: 'w-[76px]' },
  topbar: 'h-16'
} as const

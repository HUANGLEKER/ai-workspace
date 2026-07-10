import { describe, expect, it } from 'vitest'
import { appShell, designTokens, pageWidths } from '../design'

describe('design system contract', () => {
  it('exposes semantic surfaces and accessible interaction states', () => {
    expect(designTokens.surface).toBe('var(--surface-base)')
    expect(designTokens.focusRing).toBe('var(--focus-ring)')
    expect(designTokens.motionReduce).toBe('(prefers-reduced-motion: reduce)')
  })

  it('keeps page widths and shell dimensions consistent', () => {
    expect(pageWidths.content).toBe('max-w-[1080px]')
    expect(pageWidths.wide).toBe('max-w-[1440px]')
    expect(appShell.sidebar.expanded).toBe('w-[264px]')
    expect(appShell.topbar).toBe('h-16')
  })
})

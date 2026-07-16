import { describe, expect, it } from 'vitest'
import { appShell, designTokens, pageWidths, workspaceDensity } from '../design'

describe('design system contract', () => {
  it('exposes semantic surfaces and accessible interaction states', () => {
    expect(designTokens.canvas).toBe('var(--c-canvas)')
    expect(designTokens.surface).toBe('var(--surface-base)')
    expect(designTokens.surfaceRaised).toBe('var(--surface-raised)')
    expect(designTokens.focusRing).toBe('var(--focus-ring)')
    expect(designTokens.motionReduce).toBe('(prefers-reduced-motion: reduce)')
  })

  it('keeps page widths and shell dimensions consistent', () => {
    expect(pageWidths.reading).toBe('max-w-[960px]')
    expect(pageWidths.content).toBe('max-w-[1180px]')
    expect(pageWidths.wide).toBe('max-w-[1600px]')
    expect(appShell.rail.desktop).toBe('w-[76px]')
    expect(appShell.topbar).toBe('h-[72px]')
    expect(appShell.contextPanel.desktop).toBe('w-[380px]')
    expect(appShell.contextPanel.responsive).toBe('w-full sm:w-[380px]')
    expect(workspaceDensity.comfortable).toBe('gap-6')
  })
})

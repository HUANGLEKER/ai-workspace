import { describe, expect, it } from 'vitest'
import { appShell, designTokens, pageWidths, workspaceDensity } from '../design'

describe('design system contract', () => {
  it('exposes semantic surfaces and accessible interaction states', () => {
    expect(designTokens.canvas).toBe('var(--c-canvas)')
    expect(designTokens.surface).toBe('var(--c-surface)')
    expect(designTokens.surfaceSubtle).toBe('var(--c-surface-subtle)')
    expect(designTokens.surfaceRaised).toBe('var(--c-surface-raised)')
    expect(designTokens.surfaceHover).toBe('var(--c-surface-hover)')
    expect(designTokens.overlay).toBe('var(--c-overlay)')
    expect(designTokens.focusRing).toBe('var(--c-focus-ring)')
    expect(designTokens.motionReduce).toBe('(prefers-reduced-motion: reduce)')
  })

  it('keeps page widths and shell dimensions synchronized with Precision Slate', () => {
    expect(pageWidths.reading).toBe('max-w-[920px]')
    expect(pageWidths.content).toBe('max-w-[1200px]')
    expect(pageWidths.wide).toBe('max-w-[1440px]')
    expect(pageWidths.full).toBe('max-w-none')
    expect(appShell.rail).toBe('w-[56px]')
    expect(appShell.domainNav).toBe('w-[212px]')
    expect(appShell.topbar).toBe('h-12')
    expect(appShell.subNavBar).toBe('h-10')
    expect(appShell.sessionSidebar).toBe('w-[252px]')
    expect(appShell.workflowSidebar).toBe('w-[228px]')
    expect(appShell.inspectorPanel).toBe('w-[320px]')
    expect(workspaceDensity.compact).toBe('gap-4')
    expect(workspaceDensity.comfortable).toBe('gap-5')
  })
})

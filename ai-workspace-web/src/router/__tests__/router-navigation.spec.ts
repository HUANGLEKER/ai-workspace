import { getActiveDomain, getVisibleDomains, isNavItemActive } from '@/layout/navigation'
import { describe, expect, it } from 'vitest'

describe('navigation and RBAC domain visibility', () => {
  it('hides admin-only domains and items for standard users', () => {
    const domains = getVisibleDomains(false)
    expect(domains.some((d) => d.id === 'system')).toBe(false)
    const obs = domains.find((d) => d.id === 'observability')
    expect(obs?.items.some((i) => i.path === '/monitor')).toBe(false)
    expect(obs?.items.some((i) => i.path === '/observability')).toBe(true)
  })

  it('shows admin domains and monitor for administrators', () => {
    const domains = getVisibleDomains(true)
    expect(domains.some((d) => d.id === 'system')).toBe(true)
    const obs = domains.find((d) => d.id === 'observability')
    expect(obs?.items.some((i) => i.path === '/monitor')).toBe(true)
  })

  it('matches nested paths like experiment report under evaluation domain', () => {
    expect(isNavItemActive('/evaluation/experiment/42', '/evaluation/experiment')).toBe(true)
    const active = getActiveDomain('/evaluation/experiment/42', false)
    expect(active?.id).toBe('evaluation')
  })
})

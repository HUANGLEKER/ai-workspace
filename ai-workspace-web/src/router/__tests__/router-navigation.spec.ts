import { describe, expect, it } from 'vitest'
import {
  getActiveDomain,
  getActiveNavItem,
  getVisibleDomains,
  isNavItemActive,
  partitionDomainsByPlacement,
} from '@/layout/navigation'

describe('navigation and RBAC domain visibility', () => {
  it('hides admin-only domains and items for standard users', () => {
    const domains = getVisibleDomains(false)
    expect(domains.some((d) => d.id === 'system')).toBe(false)
    const obs = domains.find((d) => d.id === 'observability')
    expect(obs?.items.some((i) => i.path === '/monitor')).toBe(false)
    expect(obs?.items.some((i) => i.path === '/observability')).toBe(true)

    const { main, bottom } = partitionDomainsByPlacement(domains)
    expect(main.length).toBe(domains.length)
    expect(bottom).toEqual([])
  })

  it('shows admin domains anchored at bottom placement and monitor for administrators', () => {
    const domains = getVisibleDomains(true)
    const systemDomain = domains.find((d) => d.id === 'system')
    expect(systemDomain).toBeDefined()
    expect(systemDomain?.placement).toBe('bottom')

    const { main, bottom } = partitionDomainsByPlacement(domains)
    expect(bottom.map((d) => d.id)).toEqual(['system'])
    expect(main.some((d) => d.id === 'system')).toBe(false)

    const obs = domains.find((d) => d.id === 'observability')
    expect(obs?.items.some((i) => i.path === '/monitor')).toBe(true)
  })

  it('matches nested paths like experiment report under evaluation domain', () => {
    expect(isNavItemActive('/evaluation/experiment/42', '/evaluation/experiment')).toBe(true)
    const active = getActiveDomain('/evaluation/experiment/42', false)
    expect(active?.id).toBe('evaluation')
    expect(getActiveNavItem('/evaluation/experiment/42', false)?.path).toBe(
      '/evaluation/experiment',
    )
  })

  it('configures compactHeaderSubNav on /knowledge/rag and suppressHeaderTitle on /workflow', () => {
    const ragItem = getActiveNavItem('/knowledge/rag', false)
    expect(ragItem?.compactHeaderSubNav).toBe(true)
    expect(getActiveNavItem('/knowledge/base', false)?.compactHeaderSubNav).toBeUndefined()
    expect(getActiveNavItem('/knowledge/document', false)?.compactHeaderSubNav).toBeUndefined()

    const workflowItem = getActiveNavItem('/workflow', false)
    expect(workflowItem?.suppressHeaderTitle).toBe(true)
    expect(getActiveNavItem('/dashboard', false)?.suppressHeaderTitle).toBeUndefined()
  })
})

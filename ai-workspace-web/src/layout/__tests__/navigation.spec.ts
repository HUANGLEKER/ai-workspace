import { describe, expect, it } from 'vitest'
import {
  getActiveDomain,
  getVisibleDomains,
  isNavItemActive,
  navDomains
} from '../navigation'

describe('layout navigation', () => {
  it('exposes product domains in the canonical order', () => {
    expect(navDomains.map((domain) => domain.id)).toEqual([
      'home',
      'chat',
      'knowledge',
      'memory',
      'agent',
      'workflow',
      'evaluation',
      'extensions',
      'observability',
      'system'
    ])
  })

  it('does not expose the system domain to regular users', () => {
    expect(getVisibleDomains(false).map((domain) => domain.id)).not.toContain('system')
  })

  it.each([false, true])('keeps every visible domain and item navigable (isAdmin=%s)', (isAdmin) => {
    for (const domain of getVisibleDomains(isAdmin)) {
      expect(domain.label.trim()).not.toBe('')
      expect(domain.items.length).toBeGreaterThan(0)
      for (const item of domain.items) {
        expect(item.title.trim()).not.toBe('')
        expect(item.path).toMatch(/^\//)
      }
    }
  })

  it('does not leak any administrator domain or item to regular users', () => {
    const regularDomains = getVisibleDomains(false)

    expect(regularDomains.some((domain) => domain.admin)).toBe(false)
    expect(regularDomains.flatMap((domain) => domain.items).some((item) => item.admin)).toBe(false)
  })

  it('includes user management in the administrator system domain', () => {
    const system = getVisibleDomains(true).find((domain) => domain.id === 'system')

    expect(system?.items.map((item) => item.path)).toContain('/system/user')
  })

  it.each([
    ['evaluation', ['/evaluation/dataset', '/evaluation/experiment']],
    ['extensions', ['/file', '/tool', '/plugin', '/webhook', '/mcp']],
    ['observability', ['/observability', '/monitor']],
    ['system', ['/system/user', '/system/model', '/system/job']]
  ] as const)('keeps the %s domain entries available to administrators', (domainId, expectedPaths) => {
    const domain = getVisibleDomains(true).find((entry) => entry.id === domainId)

    expect(domain?.items.map((item) => item.path)).toEqual(expectedPaths)
  })

  it('does not expose administrator observability items to regular users', () => {
    const observability = getVisibleDomains(false).find((domain) => domain.id === 'observability')

    expect(observability?.items.map((item) => item.path)).not.toContain('/monitor')
  })

  it('keeps administrator items visible to administrators', () => {
    const paths = getVisibleDomains(true).flatMap((domain) =>
      domain.items.map((item) => item.path)
    )

    expect(paths).toContain('/monitor')
    expect(paths).toContain('/system/user')
  })

  it('resolves nested product paths to their active domain', () => {
    expect(getActiveDomain('/knowledge/document')?.id).toBe('knowledge')
  })

  it('does not resolve administrator domains or items for regular users', () => {
    expect(getActiveDomain('/monitor')).toBeUndefined()
    expect(getActiveDomain('/system/user')).toBeUndefined()
  })

  it('resolves administrator domains and items for administrators', () => {
    expect(getActiveDomain('/monitor', true)?.id).toBe('observability')
    expect(getActiveDomain('/system/user', true)?.id).toBe('system')
  })

  it('marks exact and nested routes as active', () => {
    expect(isNavItemActive('/knowledge/base', '/knowledge/base')).toBe(true)
    expect(isNavItemActive('/knowledge/base/detail', '/knowledge/base')).toBe(true)
    expect(isNavItemActive('/knowledge/rag', '/knowledge/base')).toBe(false)
  })
})

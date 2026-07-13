import { describe, expect, it, vi } from 'vitest'

vi.hoisted(() => {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined })
  })
})

import router, { resolveRouteAccess } from '../index'

describe('router admin access contract', () => {
  const adminRoutes = ['/monitor', '/system/user', '/system/model', '/system/job']

  it.each(adminRoutes)('redirects a regular user from %s to the dashboard', (path) => {
    expect(router.resolve(path).meta.requiresAdmin).toBe(true)
    expect(resolveRouteAccess(router.resolve(path), {
      isLoggedIn: true,
      hasUserInfo: true,
      isAdmin: false
    })).toBe('/dashboard')
  })

  it.each(adminRoutes)('allows an administrator to keep %s', (path) => {
    expect(router.resolve(path).meta.requiresAdmin).toBe(true)
    expect(resolveRouteAccess(router.resolve(path), {
      isLoggedIn: true,
      hasUserInfo: true,
      isAdmin: true
    })).toBeUndefined()
  })
})

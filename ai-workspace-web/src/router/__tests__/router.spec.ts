import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { createMemoryHistory, createRouter, type RouteRecordRaw } from 'vue-router'

vi.hoisted(() => {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined })
  })
})

import productionRouter, { installAccessGuard } from '../index'

const View = { template: '<div />' }
const adminPaths = ['/monitor', '/system/user', '/system/model', '/system/job']
const routes: RouteRecordRaw[] = [
  { path: '/login', component: View, meta: { requiresAuth: false } },
  { path: '/', redirect: '/dashboard' },
  { path: '/dashboard', component: View },
  ...adminPaths.map((path) => ({ path, component: View, meta: { requiresAdmin: true } })),
  { path: '/:pathMatch(.*)*', redirect: '/' }
]

interface MockAuthStore {
  isLoggedIn: boolean
  userInfo: object | null
  isAdmin: boolean
  fetchUserInfo: Mock<() => Promise<void>>
}

function setup(auth: MockAuthStore) {
  const router = createRouter({ history: createMemoryHistory(), routes })
  installAccessGuard(router, () => auth)
  return router
}

function authStore(overrides: Partial<MockAuthStore> = {}): MockAuthStore {
  return {
    isLoggedIn: true,
    userInfo: { id: 1 },
    isAdmin: false,
    fetchUserInfo: vi.fn(async () => undefined),
    ...overrides
  }
}

beforeEach(() => vi.restoreAllMocks())

describe('router access guard', () => {
  it.each([
    ['/memory', 'memory'],
    ['/evaluation/dataset', 'evaluation'],
    ['/evaluation/experiment', 'evaluation'],
    ['/evaluation/experiment/42', 'evaluation'],
    ['/file', 'extensions'],
    ['/tool', 'extensions'],
    ['/plugin', 'extensions'],
    ['/webhook', 'extensions'],
    ['/mcp', 'extensions'],
    ['/observability', 'observability'],
    ['/profile', 'home']
  ])('keeps production route %s reachable in the %s domain', (path, domain) => {
    const resolved = productionRouter.resolve(path)

    expect(resolved.matched.length).toBeGreaterThan(0)
    expect(resolved.meta.domain).toBe(domain)
    expect(resolved.meta.requiresAdmin).not.toBe(true)
  })

  it.each([
    ['/monitor', 'observability'],
    ['/system/user', 'system'],
    ['/system/model', 'system'],
    ['/system/job', 'system']
  ])('marks production route %s as admin-only in the %s domain', (path, domain) => {
    const resolved = productionRouter.resolve(path)
    expect(resolved.meta.requiresAdmin).toBe(true)
    expect(resolved.meta.domain).toBe(domain)
  })

  it('keeps an unauthenticated login request on the login page without fetching user info', async () => {
    const auth = authStore({ isLoggedIn: false, userInfo: null })
    const router = setup(auth)
    await router.push('/login')
    expect(router.currentRoute.value.path).toBe('/login')
    expect(auth.fetchUserInfo).not.toHaveBeenCalled()
  })

  it('redirects an unauthenticated protected request to login with its full path', async () => {
    const router = setup(authStore({ isLoggedIn: false, userInfo: null }))
    await router.push('/dashboard?tab=recent')
    expect(router.currentRoute.value.path).toBe('/login')
    expect(router.currentRoute.value.query.redirect).toBe('/dashboard?tab=recent')
  })

  it('redirects an authenticated login request to the dashboard', async () => {
    const router = setup(authStore())
    await router.push('/login')
    expect(router.currentRoute.value.path).toBe('/dashboard')
  })

  it('resolves an unknown route through the root redirect to the dashboard', async () => {
    const router = setup(authStore())
    await router.push('/does-not-exist')
    expect(router.currentRoute.value.path).toBe('/dashboard')
  })

  it.each(adminPaths)('redirects a regular user from %s to the dashboard', async (path) => {
    const router = setup(authStore())
    await router.push(path)
    expect(router.currentRoute.value.path).toBe('/dashboard')
  })

  it.each(adminPaths)('allows an administrator to keep %s', async (path) => {
    const router = setup(authStore({ isAdmin: true }))
    await router.push(path)
    expect(router.currentRoute.value.path).toBe(path)
  })

  it('fetches missing user info before deciding admin access', async () => {
    const auth = authStore({ userInfo: null })
    auth.fetchUserInfo.mockImplementation(async () => {
      auth.userInfo = { id: 1 }
      auth.isAdmin = true
    })
    const router = setup(auth)
    await router.push('/monitor')
    expect(auth.fetchUserInfo).toHaveBeenCalledOnce()
    expect(router.currentRoute.value.path).toBe('/monitor')
  })

  it('continues safely after user info fetch fails and uses the current admin state', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const auth = authStore({ userInfo: null, isAdmin: false, fetchUserInfo: vi.fn().mockRejectedValue(new Error('offline')) })
    const router = setup(auth)
    await router.push('/monitor')
    expect(router.currentRoute.value.path).toBe('/dashboard')
    expect(auth.fetchUserInfo).toHaveBeenCalled()
    expect(warn).toHaveBeenCalled()
  })

  it('continues a protected navigation after user info fetch fails for a current admin', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const auth = authStore({ userInfo: null, isAdmin: true, fetchUserInfo: vi.fn().mockRejectedValue(new Error('offline')) })
    const router = setup(auth)
    await router.push('/monitor')
    expect(router.currentRoute.value.path).toBe('/monitor')
  })
})

import { createApp, h, nextTick } from 'vue'
import { createPinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.hoisted(() => {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined })
  })
})
import ProductRail from '../ProductRail.vue'
import GlobalHeader from '../GlobalHeader.vue'

const mounted: Array<ReturnType<typeof createApp>> = []
const mountedRouters = new WeakMap<HTMLElement, ReturnType<typeof createRouter>>()

async function mount(component: object, props: Record<string, unknown>) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/dashboard', component: { render: () => null } }, { path: '/profile', component: { render: () => null } }] })
  await router.push('/dashboard')
  const app = createApp({ render: () => h(component, props) })
  app.use(createPinia()).use(router).mount(host)
  mountedRouters.set(host, router)
  mounted.push(app)
  await nextTick()
  return host
}

afterEach(() => {
  mounted.splice(0).forEach((app) => app.unmount())
  document.body.innerHTML = ''
})

describe('workspace shell accessibility', () => {
  it('keeps the global header and product brand aligned at 72 pixels', async () => {
    const headerHost = await mount(GlobalHeader, { title: '工作台' })
    expect(headerHost.querySelector('header')?.classList.contains('h-[72px]')).toBe(true)

    const railHost = await mount(ProductRail, { collapsed: false, mobileOpen: false })
    const desktopRail = railHost.querySelector('aside.hidden')!
    expect(desktopRail.firstElementChild?.classList.contains('h-[72px]')).toBe(true)
  })


  it('keeps mobile labels visible when desktop rail is collapsed', async () => {
    const host = await mount(ProductRail, { collapsed: true, mobileOpen: true })
    const drawer = host.querySelector('[data-mobile-rail]')!
    expect(drawer.textContent).toContain('首页')
    expect(drawer.textContent).toContain('切换主题')
  })

  it('makes the closed mobile drawer hidden and opens it as a modal dialog', async () => {
    const closed = await mount(ProductRail, { collapsed: false, mobileOpen: false })
    const closedDrawer = closed.querySelector('[data-mobile-rail]') as HTMLElement
    expect(closedDrawer.getAttribute('aria-hidden')).toBe('true')
    expect(closedDrawer.hasAttribute('inert')).toBe(true)

    const open = await mount(ProductRail, { collapsed: false, mobileOpen: true })
    const openDrawer = open.querySelector('[data-mobile-rail]')!
    expect(openDrawer.getAttribute('role')).toBe('dialog')
    expect(openDrawer.getAttribute('aria-modal')).toBe('true')
  })

  it('closes the mobile drawer on Escape and exposes labels for icon controls', async () => {
    let closes = 0
    const host = await mount(ProductRail, { collapsed: true, mobileOpen: true, onCloseMobile: () => closes++ })
    const drawer = host.querySelector('[data-mobile-rail]')!
    drawer.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(closes).toBe(1)
    expect(host.querySelector('[aria-label="切换主题"]')).not.toBeNull()
    expect(host.querySelector('[aria-label="个人资料"]')).not.toBeNull()
    expect(host.querySelector('[aria-label="展开产品导航"]')).not.toBeNull()

    const expandedHost = await mount(ProductRail, { collapsed: false, mobileOpen: false })
    expect(expandedHost.querySelector('[aria-label="折叠产品导航"]')).not.toBeNull()
  })

  it('shows the resolved service state and hides unavailable health checks', async () => {
    const healthy = await mount(GlobalHeader, { title: '工作台', serviceHealthy: true })
    expect(healthy.textContent).toContain('服务正常')

    const unavailable = await mount(GlobalHeader, { title: '工作台', showServiceStatus: false })
    expect(unavailable.textContent).not.toContain('状态未知')
    expect(healthy.querySelector('[aria-label="账户菜单"]')).not.toBeNull()
  })

  it('keeps profile access in the account menu', async () => {
    const host = await mount(GlobalHeader, { title: '工作台' })
    const trigger = host.querySelector('[aria-label="账户菜单"]') as HTMLButtonElement

    trigger.click()
    await nextTick()

    const profileItem = Array.from(document.body.querySelectorAll('[role="menuitem"]'))
      .find((item) => item.textContent?.includes('个人信息')) as HTMLElement
    expect(profileItem).toBeDefined()

    profileItem.focus()
    profileItem.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))

    await vi.waitFor(() => {
      expect(mountedRouters.get(host)?.currentRoute.value.path).toBe('/profile')
    })
  })
})

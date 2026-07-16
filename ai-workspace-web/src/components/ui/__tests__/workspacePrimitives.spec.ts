import { createApp, h, nextTick, ref, type Component } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'

const resizeObservers = vi.hoisted(() => [] as Array<{ callback: ResizeObserverCallback; disconnected: boolean }>)

vi.hoisted(() => {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined })
  })
  class ResizeObserverMock {
    callback: ResizeObserverCallback
    disconnected = false
    constructor(callback: ResizeObserverCallback) {
      this.callback = callback
      resizeObservers.push(this)
    }
    observe() {}
    unobserve() {}
    disconnect() { this.disconnected = true }
  }
  Object.defineProperty(window, 'ResizeObserver', { configurable: true, value: ResizeObserverMock })
})
import ContentSection from '../ContentSection.vue'
import MobileActionBar from '../MobileActionBar.vue'
import PageHeader from '../PageHeader.vue'
import PageShell from '../PageShell.vue'
import SplitWorkspace from '../SplitWorkspace.vue'
import AppDialog from '../AppDialog.vue'
import AppInput from '../AppInput.vue'
import * as ui from '../index'

const apps: Array<ReturnType<typeof createApp>> = []

async function mount(component: Component, props: Record<string, unknown> = {}, slots: Record<string, () => unknown> = {}) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const app = createApp({ render: () => h(component, props, slots) })
  app.mount(host)
  apps.push(app)
  await nextTick()
  return host
}

afterEach(() => {
  apps.splice(0).forEach((app) => app.unmount())
  document.body.innerHTML = ''
  resizeObservers.splice(0)
})

describe('workspace primitives', () => {
  it('renders ContentSection title, description, actions and content', async () => {
    const host = await mount(ContentSection, { title: '最近运行', description: '过去 24 小时' }, {
      actions: () => h('button', '刷新'),
      default: () => h('p', '运行内容')
    })
    expect(host.querySelector('h2')?.textContent).toBe('最近运行')
    expect(host.textContent).toContain('过去 24 小时')
    expect(host.textContent).toContain('刷新')
    expect(host.textContent).toContain('运行内容')
  })

  it('keeps SplitWorkspace aside mounted and inert while closed', async () => {
    const open = await mount(SplitWorkspace, { asideOpen: true, asideWidth: 'lg' }, {
      main: () => h('p', '主内容'), aside: () => h('p', '上下文')
    })
    expect(open.textContent).toContain('主内容')
    expect(open.querySelector('aside')?.textContent).toContain('上下文')

    const asideOpen = ref(true)
    const host = document.createElement('div')
    document.body.appendChild(host)
    const app = createApp({ render: () => h(SplitWorkspace, { asideOpen: asideOpen.value }, {
      main: () => h('p', '主内容'), aside: () => h('input', { value: '保留状态' })
    }) })
    app.mount(host)
    apps.push(app)
    await nextTick()
    const aside = host.querySelector('aside')!
    const input = host.querySelector('input')!
    asideOpen.value = false
    await nextTick()
    expect(host.querySelector('aside')).toBe(aside)
    expect(host.querySelector('input')).toBe(input)
    expect(aside.getAttribute('aria-hidden')).toBe('true')
    expect(aside.hasAttribute('inert')).toBe(true)
    expect((aside as HTMLElement).hidden).toBe(true)
  })

  it('exports every workspace primitive from the shared entrypoint', () => {
    expect(ui).toMatchObject({ ContentSection, MobileActionBar, PageHeader, PageShell, SplitWorkspace })
    expect(ui.StatStrip).toBeDefined()
  })

  it('preserves PageShell spacing by default and applies density only when explicit', async () => {
    const legacy = await mount(PageShell)
    expect(legacy.querySelector('section')!.firstElementChild!.className).not.toMatch(/\bpy-/)

    const host = await mount(PageShell, { variant: 'immersive', density: 'compact', maxWidth: 'content', gap: 'lg' }, {
      default: () => '页面'
    })
    const shell = host.querySelector('section')!
    const content = shell.firstElementChild!
    expect(shell.className).toContain('min-h-full')
    expect(content.className).toContain('max-w-[1180px]')
    expect(content.className).toContain('gap-7')
    expect(content.className).toContain('py-3')

    const comfortable = await mount(PageShell, { density: 'comfortable' })
    expect(comfortable.querySelector('section')!.firstElementChild!.className).toContain('py-6')
  })

  it('renders PageHeader eyebrow and compact layout with wrapping actions', async () => {
    const host = await mount(PageHeader, { title: '知识库', description: '管理知识', eyebrow: 'Knowledge', compact: true }, {
      actions: () => h('button', '新建')
    })
    expect(host.textContent).toContain('Knowledge')
    expect(host.querySelector('h1')?.textContent).toBe('知识库')
    expect(host.querySelector('h1')?.className).toContain('text-xl')
    expect(host.querySelector('[data-page-header-actions]')?.className).toContain('flex-wrap')
    expect(host.querySelector('[data-page-header-actions]')?.getAttribute('aria-label')).toBe('页面操作')
    expect(host.querySelector('[role="toolbar"]')).toBeNull()
  })

  it('sizes the default MobileActionBar spacer from the observed fixed bar and disconnects on unmount', async () => {
    const host = await mount(MobileActionBar, { ariaLabel: '页面操作' }, {
      default: () => h('button', '保存')
    })
    const bar = host.querySelector('[role="toolbar"]')!
    expect(bar.getAttribute('aria-label')).toBe('页面操作')
    expect(bar.className).toContain('md:hidden')
    expect((bar as HTMLElement).style.paddingBottom).toContain('safe-area-inset-bottom')
    const spacer = host.querySelector('[data-mobile-action-spacer]') as HTMLElement
    expect(spacer).not.toBeNull()
    Object.defineProperty(bar, 'offsetHeight', { configurable: true, value: 96 })
    resizeObservers[0].callback([], resizeObservers[0] as unknown as ResizeObserver)
    await nextTick()
    expect(spacer.style.height).toBe('96px')
    apps.pop()!.unmount()
    expect(resizeObservers[0].disconnected).toBe(true)
  })

  it('allows callers to disable the MobileActionBar spacer', async () => {
    const host = await mount(MobileActionBar, { spacer: false })
    expect(host.querySelector('[data-mobile-action-spacer]')).toBeNull()
  })

  it('moves initial dialog focus to the first interactive field', async () => {
    const trigger = document.createElement('button')
    document.body.appendChild(trigger)
    trigger.focus()
    await mount(AppDialog, { modelValue: true, title: '编辑账户' }, {
      default: () => h('input', { 'aria-label': '用户名' }),
      footer: () => h('button', '保存'),
    })
    await nextTick()
    await new Promise(resolve => setTimeout(resolve, 100))
    expect((document.activeElement as HTMLElement)?.getAttribute('aria-label')).toBe('用户名')
  })

  it('forwards autocomplete to the native input', async () => {
    const host = await mount(AppInput, { type: 'password', autocomplete: 'current-password' })
    expect(host.querySelector('input')?.getAttribute('autocomplete')).toBe('current-password')
  })
})

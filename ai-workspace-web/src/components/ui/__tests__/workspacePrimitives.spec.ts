import { createApp, h, nextTick, type Component } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.hoisted(() => {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined })
  })
})
import ContentSection from '../ContentSection.vue'
import MobileActionBar from '../MobileActionBar.vue'
import PageHeader from '../PageHeader.vue'
import PageShell from '../PageShell.vue'
import SplitWorkspace from '../SplitWorkspace.vue'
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

  it('renders SplitWorkspace aside only while open without losing main content', async () => {
    const open = await mount(SplitWorkspace, { asideOpen: true, asideWidth: 'lg' }, {
      main: () => h('p', '主内容'), aside: () => h('p', '上下文')
    })
    expect(open.textContent).toContain('主内容')
    expect(open.querySelector('aside')?.textContent).toContain('上下文')

    const closed = await mount(SplitWorkspace, { asideOpen: false }, {
      main: () => h('p', '主内容'), aside: () => h('p', '上下文')
    })
    expect(closed.textContent).toContain('主内容')
    expect(closed.querySelector('aside')).toBeNull()
  })

  it('exports every workspace primitive from the shared entrypoint', () => {
    expect(ui).toMatchObject({ ContentSection, MobileActionBar, PageHeader, PageShell, SplitWorkspace })
    expect(ui.StatStrip).toBeDefined()
  })

  it('supports PageShell variants and density while preserving legacy width and gap props', async () => {
    const host = await mount(PageShell, { variant: 'immersive', density: 'compact', maxWidth: 'content', gap: 'lg' }, {
      default: () => '页面'
    })
    const shell = host.querySelector('section')!
    const content = shell.firstElementChild!
    expect(shell.className).toContain('min-h-full')
    expect(content.className).toContain('max-w-[1180px]')
    expect(content.className).toContain('gap-7')
    expect(content.className).toContain('py-3')
  })

  it('renders PageHeader eyebrow and compact layout with wrapping actions', async () => {
    const host = await mount(PageHeader, { title: '知识库', description: '管理知识', eyebrow: 'Knowledge', compact: true }, {
      actions: () => h('button', '新建')
    })
    expect(host.textContent).toContain('Knowledge')
    expect(host.querySelector('h1')?.textContent).toBe('知识库')
    expect(host.querySelector('h1')?.className).toContain('text-xl')
    expect(host.querySelector('[data-page-header-actions]')?.className).toContain('flex-wrap')
  })

  it('provides an accessible mobile action bar and optional layout spacer', async () => {
    const host = await mount(MobileActionBar, { ariaLabel: '页面操作', spacer: true }, {
      default: () => h('button', '保存')
    })
    const bar = host.querySelector('[role="toolbar"]')!
    expect(bar.getAttribute('aria-label')).toBe('页面操作')
    expect(bar.className).toContain('md:hidden')
    expect((bar as HTMLElement).style.paddingBottom).toContain('safe-area-inset-bottom')
    expect(host.querySelector('[data-mobile-action-spacer]')).not.toBeNull()
  })
})

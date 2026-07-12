import { createApp, h, nextTick, ref } from 'vue'
import { afterEach, describe, expect, it } from 'vitest'
import ContextPanel from '../ContextPanel.vue'

const apps: Array<ReturnType<typeof createApp>> = []

async function mountPanel(props: Record<string, unknown>) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const app = createApp({ render: () => h(ContextPanel, props as any, { default: () => h('button', { 'data-content-action': '' }, '内容操作') }) })
  app.mount(host)
  apps.push(app)
  await nextTick()
  return host
}

afterEach(() => {
  apps.splice(0).forEach((app) => app.unmount())
  document.body.innerHTML = ''
})

describe('ContextPanel', () => {
  it('teleports an open overlay dialog to body with its accessible name', async () => {
    const host = await mountPanel({ open: true, title: '运行详情' })
    expect(host.querySelector('[role="dialog"]')).toBeNull()
    const dialog = document.body.querySelector('[role="dialog"]')!
    expect(dialog.getAttribute('aria-label')).toBe('运行详情')
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    expect(dialog.classList.contains('w-[380px]')).toBe(true)
    expect(document.body.querySelector('[data-context-panel-backdrop]')).not.toBeNull()
    expect(dialog.querySelector('[aria-label="关闭运行详情"]')).not.toBeNull()
  })

  it('does not render a dialog when closed', async () => {
    await mountPanel({ open: false, title: '运行详情' })
    expect(document.body.querySelector('[role="dialog"]')).toBeNull()
  })

  it('renders pinned mode inline as complementary without a backdrop', async () => {
    const host = await mountPanel({ open: true, title: '运行详情', mode: 'pinned' })
    const panel = host.querySelector('[role="complementary"]')!
    expect(panel.getAttribute('aria-label')).toBe('运行详情')
    expect(panel.getAttribute('aria-modal')).toBeNull()
    expect(document.body.querySelector('[data-context-panel-backdrop]')).toBeNull()
  })

  it('emits close for Escape and the close button', async () => {
    let closes = 0
    await mountPanel({ open: true, title: '运行详情', onClose: () => closes++ })
    const dialog = document.body.querySelector('[role="dialog"]')!
    dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    ;(dialog.querySelector('[aria-label="关闭运行详情"]') as HTMLElement).click()
    expect(closes).toBe(2)
  })

  it('emits pinChange from the overlay pin control', async () => {
    const changes: boolean[] = []
    await mountPanel({ open: true, title: '运行详情', onPinChange: (value: boolean) => changes.push(value) })
    ;(document.body.querySelector('[aria-label="固定运行详情"]') as HTMLElement).click()
    expect(changes).toEqual([true])
  })

  it('uses a full-width translated drawer with modal behavior', async () => {
    await mountPanel({ open: true, title: '筛选', mode: 'drawer' })
    const drawer = document.body.querySelector('[role="dialog"]')!
    expect(drawer.getAttribute('aria-modal')).toBe('true')
    expect(drawer.className).toContain('w-full')
    expect(drawer.className).toContain('translate-x-0')
    expect(drawer.querySelector('[aria-label="关闭筛选"]')).not.toBeNull()
  })

  it('moves focus inside, traps Tab, and restores the previous focus after closing', async () => {
    const trigger = document.createElement('button')
    trigger.textContent = '打开'
    document.body.appendChild(trigger)
    trigger.focus()
    const open = ref(true)
    const host = document.createElement('div')
    document.body.appendChild(host)
    const app = createApp({ render: () => h(ContextPanel, { open: open.value, title: '详情' }, { default: () => h('button', { 'data-content-action': '' }, '内容操作') }) })
    app.mount(host)
    apps.push(app)
    await nextTick()

    const dialog = document.body.querySelector('[role="dialog"]')!
    const buttons = Array.from(dialog.querySelectorAll<HTMLElement>('button'))
    expect(dialog.contains(document.activeElement)).toBe(true)
    buttons.at(-1)!.focus()
    buttons.at(-1)!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))
    expect(document.activeElement).toBe(buttons[0])
    buttons[0].focus()
    buttons[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }))
    expect(document.activeElement).toBe(buttons.at(-1))

    open.value = false
    await nextTick()
    expect(document.activeElement).toBe(trigger)
  })
})

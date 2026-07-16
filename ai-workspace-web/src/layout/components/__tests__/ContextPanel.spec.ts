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
    const title = dialog.querySelector('h2')!
    expect(title.id).not.toBe('')
    expect(dialog.getAttribute('aria-labelledby')).toBe(title.id)
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    expect(dialog.className).toContain('sm:w-[380px]')
    const backdrop = document.body.querySelector('[data-context-panel-backdrop]')!
    expect(backdrop.tagName).toBe('DIV')
    expect(backdrop.getAttribute('aria-hidden')).toBe('true')
    expect(backdrop.getAttribute('tabindex')).toBeNull()
    expect(dialog.querySelector('[aria-label="关闭运行详情"]')).not.toBeNull()
  })

  it('does not render a dialog when closed', async () => {
    await mountPanel({ open: false, title: '运行详情' })
    expect(document.body.querySelector('[role="dialog"]')).toBeNull()
  })

  it('renders pinned mode inline as complementary without a backdrop', async () => {
    const host = await mountPanel({ open: true, title: '运行详情', mode: 'pinned' })
    const panel = host.querySelector('[role="complementary"]')!
    expect(panel.getAttribute('aria-labelledby')).toBe(panel.querySelector('h2')!.id)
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

  it('closes from the non-interactive backdrop', async () => {
    let closes = 0
    await mountPanel({ open: true, title: '运行详情', onClose: () => closes++ })
    ;(document.body.querySelector('[data-context-panel-backdrop]') as HTMLElement).click()
    expect(closes).toBe(1)
  })

  it('does not close pinned mode on Escape or steal focus', async () => {
    const trigger = document.createElement('button')
    document.body.appendChild(trigger)
    trigger.focus()
    let closes = 0
    const host = await mountPanel({ open: true, title: '详情', mode: 'pinned', onClose: () => closes++ })
    host.querySelector('[role="complementary"]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(closes).toBe(0)
    expect(document.activeElement).toBe(trigger)
  })

  it('emits pinChange from the overlay pin control', async () => {
    const changes: boolean[] = []
    await mountPanel({ open: true, title: '运行详情', onPinChange: (value: boolean) => changes.push(value) })
    ;(document.body.querySelector('[aria-label="固定运行详情"]') as HTMLElement).click()
    expect(changes).toEqual([true])
  })

  it('can hide the pin control when the consumer does not support pinned mode', async () => {
    await mountPanel({ open: true, title: '记忆详情', showPin: false })
    const dialog = document.body.querySelector('[role="dialog"]')!
    expect(dialog.querySelector('[aria-label="固定记忆详情"]')).toBeNull()
    expect(dialog.querySelector('[aria-label="关闭记忆详情"]')).not.toBeNull()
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

  it('restores modal focus and scroll state when switching to pinned', async () => {
    document.body.style.overflow = 'scroll'
    const trigger = document.createElement('button')
    document.body.appendChild(trigger)
    trigger.focus()
    const mode = ref<'overlay' | 'pinned'>('overlay')
    const host = document.createElement('div')
    document.body.appendChild(host)
    const app = createApp({ render: () => h(ContextPanel, { open: true, title: '详情', mode: mode.value }) })
    app.mount(host)
    apps.push(app)
    await nextTick()
    expect(document.body.style.overflow).toBe('hidden')
    expect(document.body.querySelector('[role="dialog"]')!.contains(document.activeElement)).toBe(true)

    mode.value = 'pinned'
    await nextTick()
    expect(document.body.style.overflow).toBe('scroll')
    expect(document.activeElement).toBe(trigger)
    expect(host.querySelector('[role="complementary"]')).not.toBeNull()
  })

  it('keeps body locked until every modal instance closes and restores on unmount', async () => {
    document.body.style.overflow = 'auto'
    await mountPanel({ open: true, title: '一' })
    const secondHost = await mountPanel({ open: true, title: '二' })
    expect(document.body.style.overflow).toBe('hidden')
    apps.pop()!.unmount()
    secondHost.remove()
    expect(document.body.style.overflow).toBe('hidden')
    apps.pop()!.unmount()
    expect(document.body.style.overflow).toBe('auto')
  })

  it('keeps focus in the top modal when an underlying modal closes first', async () => {
    const trigger = document.createElement('button')
    document.body.appendChild(trigger)
    trigger.focus()
    const firstOpen = ref(true)
    const secondOpen = ref(false)
    const host = document.createElement('div')
    document.body.appendChild(host)
    const app = createApp({
      render: () => h('div', [
        h(ContextPanel, { open: firstOpen.value, title: '一' }, { default: () => h('button', '一的操作') }),
        h(ContextPanel, { open: secondOpen.value, title: '二' }, { default: () => h('button', '二的操作') })
      ])
    })
    app.mount(host)
    apps.push(app)
    await nextTick()

    secondOpen.value = true
    await nextTick()
    await nextTick()
    const dialogs = document.body.querySelectorAll<HTMLElement>('[role="dialog"]')
    const topDialog = dialogs[1]
    expect(topDialog.contains(document.activeElement)).toBe(true)

    firstOpen.value = false
    await nextTick()
    expect(topDialog.contains(document.activeElement)).toBe(true)
    expect(document.body.style.overflow).toBe('hidden')

    secondOpen.value = false
    await nextTick()
    expect(document.activeElement).toBe(trigger)
    expect(document.body.style.overflow).not.toBe('hidden')
  })

  it('does not focus a modal that closes before its deferred focus runs', async () => {
    const trigger = document.createElement('button')
    document.body.appendChild(trigger)
    trigger.focus()
    const open = ref(false)
    const host = document.createElement('div')
    document.body.appendChild(host)
    const app = createApp({ render: () => h(ContextPanel, { open: open.value, title: '详情' }) })
    app.mount(host)
    apps.push(app)

    open.value = true
    await nextTick()
    open.value = false
    await nextTick()
    expect(document.activeElement).toBe(trigger)
    expect(document.body.style.overflow).not.toBe('hidden')
  })

  it('does not focus pinned content when overlay switches mode before deferred focus runs', async () => {
    const trigger = document.createElement('button')
    document.body.appendChild(trigger)
    trigger.focus()
    const mode = ref<'overlay' | 'pinned'>('overlay')
    const host = document.createElement('div')
    document.body.appendChild(host)
    const app = createApp({ render: () => h(ContextPanel, { open: true, title: '详情', mode: mode.value }) })
    app.mount(host)
    apps.push(app)
    mode.value = 'pinned'
    await nextTick()
    await nextTick()
    expect(document.activeElement).toBe(trigger)
    expect(host.querySelector('[role="complementary"]')).not.toBeNull()
  })
})

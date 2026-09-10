import { createApp, h, nextTick } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
const media = vi.hoisted(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
vi.hoisted(() => { Object.defineProperty(window, 'matchMedia', { configurable: true, value: () => media }) })
import AIWorkspaceLayout from '../AIWorkspaceLayout.vue'

let app: ReturnType<typeof createApp> | undefined
afterEach(() => { app?.unmount(); document.body.innerHTML = '' })
it('starts mobile with the conversation list closed and keeps its toggle reachable', async () => {
  const host = document.createElement('div'); document.body.append(host)
  app = createApp({ render: () => h(AIWorkspaceLayout, {}, { sidebar: () => h('button', '历史会话'), workspace: () => h('p', '对话正文') }) })
  app.mount(host); await nextTick()
  const toggle = host.querySelector<HTMLButtonElement>('button[aria-label="展开会话列表"]')
  expect(toggle).not.toBeNull()
  expect(host.querySelector('aside')).toBeNull()
  expect(toggle?.getAttribute('aria-expanded')).toBe('false')
  toggle?.click(); await nextTick(); await nextTick()
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain('历史会话')
  toggle?.click(); await nextTick()
  expect(toggle?.getAttribute('aria-expanded')).toBe('false')
})

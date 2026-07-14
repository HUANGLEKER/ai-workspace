import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, nextTick } from 'vue'
import { createPinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'

const api = vi.hoisted(() => ({
  listWebhookEndpoints: vi.fn(), getWebhookEvents: vi.fn(), addWebhookEndpoint: vi.fn(), deleteWebhookEndpoint: vi.fn(),
  listMcpServers: vi.fn(), testMcpServer: vi.fn(), addMcpServer: vi.fn(), updateMcpServer: vi.fn(), deleteMcpServer: vi.fn(),
}))
vi.mock('@/api/webhook', () => api)
vi.mock('@/api/mcp', () => api)

const apps: ReturnType<typeof createApp>[] = []
const flush = async () => { await Promise.resolve(); await Promise.resolve(); await nextTick() }
async function mount(component: object, path: string) {
  const host = document.createElement('div'); document.body.appendChild(host)
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path, component }] })
  await router.push(path); await router.isReady()
  const app = createApp(component); app.use(createPinia()).use(router); app.mount(host); apps.push(app); await flush()
  return host
}

beforeEach(() => vi.clearAllMocks())
afterEach(() => { apps.splice(0).forEach(app => app.unmount()); document.body.innerHTML = '' })

describe('extension pages runtime safety', () => {
  it('never renders raw webhook payload, error or bearer/JWT-like values', async () => {
    window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })
    const { default: WebhookPage } = await import('@/views/webhook/index.vue')
    api.listWebhookEndpoints.mockResolvedValue([{ id: 1, name: 'hook', path: 'p', eventType: 'push', targetType: 'workflow', targetId: 2, status: 1 }])
    api.getWebhookEvents.mockResolvedValue({ records: [{ id: 1, endpointId: 1, eventType: 'push', payload: 'Bearer abc.def.ghi', errorMsg: 'jwt.aaa.bbb', status: 'FAILED' }], total: 1 })
    const host = await mount(WebhookPage, '/webhook')
    expect(host.textContent).toContain('已隐藏')
    expect(host.textContent).not.toContain('Bearer')
    expect(host.textContent).not.toContain('abc.def.ghi')
    expect(host.textContent).not.toContain('jwt.aaa.bbb')
  })

  it('keeps concurrent MCP test loading isolated per server', async () => {
    window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })
    const { default: McpPage } = await import('@/views/mcp/index.vue')
    api.listMcpServers.mockResolvedValue([{ id: 1, name: 'one', transport: 'sse', url: '/1' }, { id: 2, name: 'two', transport: 'sse', url: '/2' }])
    const releases: Array<(value: object) => void> = []
    api.testMcpServer.mockImplementation(() => new Promise(resolve => releases.push(resolve)))
    const host = await mount(McpPage, '/mcp')
    const buttons = [...host.querySelectorAll('button')].filter(button => button.textContent?.includes('测试')) as HTMLButtonElement[]
    buttons[0]!.click(); buttons[0]!.click(); buttons[1]!.click(); await flush()
    expect(api.testMcpServer).toHaveBeenCalledTimes(2)
    expect(buttons[0]!.disabled).toBe(true); expect(buttons[1]!.disabled).toBe(true)
    releases[0]!({ reachable: true, latency: 1, message: 'ok' }); await flush()
    expect(buttons[0]!.disabled).toBe(false); expect(buttons[1]!.disabled).toBe(true)
    releases[1]!({ reachable: true, latency: 1, message: 'ok' }); await flush()
    expect(buttons[1]!.disabled).toBe(false)
  })
})

import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, nextTick } from 'vue'
import { createPinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
vi.hoisted(() => {
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })) })
})
import ObservabilityPage from '../index.vue'
import MonitorPage from '../../monitor/index.vue'

const api = vi.hoisted(() => ({
  getCostSummary: vi.fn(), getModelRanking: vi.fn(), listModelPrices: vi.fn(),
  pageAuditLogs: vi.fn(), pageLLMCallLogs: vi.fn(), saveModelPrice: vi.fn(),
  getServerInfo: vi.fn(), getServiceHealth: vi.fn(),
}))
vi.mock('@/api/observability', () => api)
vi.mock('@/api/monitor', () => ({ getServerInfo: api.getServerInfo, getServiceHealth: api.getServiceHealth }))

const apps: ReturnType<typeof createApp>[] = []
const flush = async () => { await Promise.resolve(); await Promise.resolve(); await nextTick() }
async function mount(component: object, path: string) {
  const host = document.createElement('div'); document.body.appendChild(host)
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/observability', component: ObservabilityPage }, { path: '/monitor', component: MonitorPage }] })
  await router.push(path); await router.isReady()
  const app = createApp(component); app.use(createPinia()).use(router); app.mount(host); apps.push(app); await flush(); return host
}
afterEach(() => { apps.splice(0).forEach(app => app.unmount()); document.body.innerHTML = ''; vi.clearAllMocks(); vi.useRealTimers() })

describe('observability pages', () => {
  it('renders the unified domain tabs and an isolated overview retry', async () => {
    api.getCostSummary.mockRejectedValue(new Error('summary offline'))
    const host = await mount(ObservabilityPage, '/observability')
    expect(host.textContent).toContain('概览')
    expect(host.textContent).toContain('调用')
    expect(host.textContent).toContain('成本')
    expect(host.textContent).toContain('审计')
    expect(host.textContent).toContain('监控')
    expect(host.textContent).toContain('summary offline')
    expect(host.querySelector('[role="alert"] button')?.textContent).toContain('重试概览')
  })

  it('keeps monitor health and machine failures independently visible', async () => {
    api.getServerInfo.mockRejectedValue(new Error('machine offline'))
    api.getServiceHealth.mockRejectedValue(new Error('health offline'))
    const host = await mount(MonitorPage, '/monitor')
    expect(host.textContent).toContain('machine offline')
    expect(host.textContent).toContain('health offline')
    expect(host.textContent).toContain('重试健康检查')
    expect(host.textContent).toContain('重试机器指标')
  })
})

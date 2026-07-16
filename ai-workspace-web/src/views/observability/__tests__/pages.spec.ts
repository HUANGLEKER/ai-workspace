import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, nextTick } from 'vue'
import { createPinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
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
const feedback = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('@/api/observability', () => api)
vi.mock('@/api/monitor', () => ({ getServerInfo: api.getServerInfo, getServiceHealth: api.getServiceHealth }))
vi.mock('@/components/ui', async importOriginal => {
  const actual = await importOriginal<typeof import('@/components/ui')>()
  return { ...actual, toast: { ...actual.toast, success: feedback.success, error: feedback.error } }
})

const apps: ReturnType<typeof createApp>[] = []
const flush = async () => { await Promise.resolve(); await Promise.resolve(); await new Promise(resolve => setTimeout(resolve, 0)); await nextTick() }
const click = async (host: HTMLElement, label: string) => { const button = [...host.querySelectorAll('button')].find(node => node.textContent?.trim() === label) as HTMLButtonElement; expect(button).toBeTruthy(); button.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, ctrlKey: false })); button.click(); await flush() }
async function mount(component: object, path: string) {
  const host = document.createElement('div'); document.body.appendChild(host)
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/observability', component: ObservabilityPage }, { path: '/monitor', component: MonitorPage }] })
  await router.push(path); await router.isReady()
  const pinia = createPinia()
  const app = createApp(component); app.use(pinia).use(router)
  useAuthStore(pinia).setUserInfo({ id: 1, username: 'admin', isAdmin: true } as never)
  app.mount(host); apps.push(app); await flush(); return { host, router }
}
afterEach(() => { apps.splice(0).forEach(app => app.unmount()); document.body.innerHTML = ''; vi.clearAllMocks(); vi.useRealTimers() })

describe('observability pages', () => {
  it.each(['resolve', 'reject'])('ignores price save %s after unmount', async (outcome) => {
    api.getModelRanking.mockResolvedValue([]); api.listModelPrices.mockResolvedValue([])
    let resolve!: () => void
    let reject!: (reason?: unknown) => void
    api.saveModelPrice.mockReturnValueOnce(new Promise<void>((resolvePromise, rejectPromise) => { resolve = resolvePromise; reject = rejectPromise }))
    const { host } = await mount(ObservabilityPage, '/observability?tab=cost')
    await click(host, '新增价格')
    await click(document.body, '保存')
    apps.pop()!.unmount()
    outcome === 'resolve' ? resolve() : reject(new Error('late failure'))
    await flush()
    expect(feedback.success).not.toHaveBeenCalled()
    expect(feedback.error).not.toHaveBeenCalled()
    expect(api.listModelPrices).toHaveBeenCalledTimes(1)
    expect(api.getCostSummary).not.toHaveBeenCalled()
  })

  it('shows one local error when active price save rejects', async () => {
    api.getModelRanking.mockResolvedValue([]); api.listModelPrices.mockResolvedValue([])
    api.saveModelPrice.mockRejectedValueOnce(new Error('price failed'))
    const { host } = await mount(ObservabilityPage, '/observability?tab=cost')
    await click(host, '新增价格'); await click(document.body, '保存'); await flush()
    expect(feedback.error).toHaveBeenCalledTimes(1)
    expect(feedback.error).toHaveBeenCalledWith('price failed')
    expect(api.listModelPrices).toHaveBeenCalledTimes(1)
  })

  it('renders the unified domain tabs and an isolated overview retry', async () => {
    api.getCostSummary.mockRejectedValue(new Error('summary offline'))
    const { host } = await mount(ObservabilityPage, '/observability')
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
    const { host } = await mount(MonitorPage, '/monitor')
    expect(host.textContent).toContain('machine offline')
    expect(host.textContent).toContain('health offline')
    expect(host.textContent).toContain('重试健康检查')
    expect(host.textContent).toContain('重试机器指标')
  })

  it('loads direct tabs and subsequent tab changes exactly by domain', async () => {
    api.pageLLMCallLogs.mockResolvedValue({ records: [], total: 0, pageNum: 1, pageSize: 10 })
    api.getModelRanking.mockResolvedValue([]); api.listModelPrices.mockResolvedValue([])
    api.pageAuditLogs.mockResolvedValue({ records: [], total: 0, pageNum: 1, pageSize: 10 })
    const { host, router } = await mount(ObservabilityPage, '/observability?tab=calls')
    expect(api.pageLLMCallLogs).toHaveBeenCalledTimes(1)
    await click(host, '成本')
    expect(router.currentRoute.value.query.tab).toBe('cost')
    expect(api.getModelRanking).toHaveBeenCalledTimes(1)
    expect(api.listModelPrices).toHaveBeenCalledTimes(1)
    await click(host, '审计')
    expect(router.currentRoute.value.query.tab).toBe('audit')
    expect(api.pageAuditLogs).toHaveBeenCalledTimes(1)
  })

  it('retries monitor sections without requesting the healthy sibling', async () => {
    api.getServerInfo.mockRejectedValue(new Error('machine offline'))
    api.getServiceHealth.mockRejectedValue(new Error('health offline'))
    const { host } = await mount(MonitorPage, '/monitor')
    await click(host, '重试健康检查')
    expect(api.getServiceHealth).toHaveBeenCalledTimes(2)
    expect(api.getServerInfo).toHaveBeenCalledTimes(1)
    await click(host, '重试机器指标')
    expect(api.getServerInfo).toHaveBeenCalledTimes(2)
    expect(api.getServiceHealth).toHaveBeenCalledTimes(2)
  })

  it('retries the active calls section after an isolated error', async () => {
    api.pageLLMCallLogs.mockRejectedValue(new Error('calls offline'))
    const { host } = await mount(ObservabilityPage, '/observability?tab=calls')
    expect(host.textContent).toContain('calls offline')
    await click(host, '重试调用日志')
    expect(api.pageLLMCallLogs).toHaveBeenCalledTimes(2)
  })
})

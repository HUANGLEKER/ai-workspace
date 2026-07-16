import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, nextTick } from 'vue'
import { createPinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'

const api = vi.hoisted(() => ({
  listTools: vi.fn(), addTool: vi.fn(), updateTool: vi.fn(), deleteTool: vi.fn(),
  listPlugins: vi.fn(), importPluginManifest: vi.fn(), deletePlugin: vi.fn(),
  listWebhookEndpoints: vi.fn(), getWebhookEvents: vi.fn(), addWebhookEndpoint: vi.fn(), deleteWebhookEndpoint: vi.fn(),
  listMcpServers: vi.fn(), testMcpServer: vi.fn(), addMcpServer: vi.fn(), updateMcpServer: vi.fn(), deleteMcpServer: vi.fn(),
}))
const feedback = vi.hoisted(() => ({
  confirm: vi.fn().mockResolvedValue(true),
  success: vi.fn(), warning: vi.fn(), error: vi.fn(), info: vi.fn(),
}))
vi.mock('@/api/tool', () => api)
vi.mock('@/api/plugin', () => api)
vi.mock('@/api/webhook', () => api)
vi.mock('@/api/mcp', () => api)
vi.mock('@/components/ui', async importOriginal => {
  const actual = await importOriginal<typeof import('@/components/ui')>()
  return { ...actual, confirm: feedback.confirm, toast: { success: feedback.success, warning: feedback.warning, error: feedback.error, info: feedback.info } }
})

const apps: ReturnType<typeof createApp>[] = []
const flush = async () => { await Promise.resolve(); await Promise.resolve(); await nextTick() }
const click = async (root: ParentNode, text: string, occurrence = 0) => {
  const buttons = [...root.querySelectorAll('button')].filter(button => button.textContent?.includes(text)) as HTMLButtonElement[]
  expect(buttons[occurrence], `button ${text}[${occurrence}]`).toBeTruthy()
  buttons[occurrence]!.click(); await flush()
  return buttons[occurrence]!
}
const input = async (element: HTMLInputElement | HTMLTextAreaElement, value: string) => {
  element.value = value; element.dispatchEvent(new Event('input', { bubbles: true })); await flush()
}
const deferred = () => {
  let resolve!: () => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<void>((resolvePromise, rejectPromise) => { resolve = resolvePromise; reject = rejectPromise })
  return { promise, resolve, reject }
}
type UnmountMutationCase = [outcome: 'resolve' | 'reject', path: string, modulePath: string, listMethod: string, mutationMethod: string, rows: readonly unknown[]]
const unmountMutationCases: UnmountMutationCase[] = ([
  ['tool', '@/views/tool/index.vue', 'listTools', 'deleteTool', [{ id: 1, name: 'Existing', toolType: 'http', enabled: 1 }]],
  ['plugin', '@/views/plugin/index.vue', 'listPlugins', 'deletePlugin', [{ id: 1, name: 'Existing', version: '1', status: 1 }]],
  ['mcp', '@/views/mcp/index.vue', 'listMcpServers', 'deleteMcpServer', [{ id: 1, name: 'Existing', transport: 'sse', enabled: 1 }]],
  ['webhook', '@/views/webhook/index.vue', 'listWebhookEndpoints', 'deleteWebhookEndpoint', [{ id: 1, name: 'Existing', path: 'hook', eventType: 'push', targetType: 'workflow', targetId: 1, status: 1 }]],
] as const).flatMap(entry => [
  ['resolve', ...entry] as UnmountMutationCase,
  ['reject', ...entry] as UnmountMutationCase,
])
async function mount(component: object, path: string) {
  const host = document.createElement('div'); document.body.appendChild(host)
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path, component }] })
  await router.push(path); await router.isReady()
  const app = createApp(component); app.use(createPinia()).use(router); app.mount(host); apps.push(app); await flush()
  return host
}

beforeEach(() => { vi.clearAllMocks(); feedback.confirm.mockResolvedValue(true) })
afterEach(() => { apps.splice(0).forEach(app => app.unmount()); document.body.innerHTML = '' })

describe('extension pages runtime safety', () => {
  it.each(unmountMutationCases)(
    'ignores %s after unmount for %s delete',
    async (outcome, path, modulePath, listMethod, mutationMethod, rows) => {
      window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })
      const list = api[listMethod as keyof typeof api] as ReturnType<typeof vi.fn>
      list.mockResolvedValue(rows)
      api.getWebhookEvents.mockResolvedValue({ records: [], total: 0 })
      const mutation = deferred()
      ;(api[mutationMethod as keyof typeof api] as ReturnType<typeof vi.fn>).mockReturnValueOnce(mutation.promise)
      const { default: Page } = await import(/* @vite-ignore */ modulePath as string)
      const host = await mount(Page, `/${path}`)
      await click(host, '删除')
      apps.pop()!.unmount()
      outcome === 'resolve' ? mutation.resolve() : mutation.reject(new Error('late failure'))
      await flush()
      expect(feedback.success).not.toHaveBeenCalled()
      expect(feedback.error).not.toHaveBeenCalled()
      expect(feedback.warning).not.toHaveBeenCalled()
      expect(list).toHaveBeenCalledTimes(1)
    },
  )

  it.each(unmountMutationCases.filter(([outcome]) => outcome === 'resolve'))(
    'shows one local error for an active %s %s delete failure',
    async (_outcome, path, modulePath, listMethod, mutationMethod, rows) => {
      window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })
      const list = api[listMethod as keyof typeof api] as ReturnType<typeof vi.fn>
      list.mockResolvedValue(rows)
      api.getWebhookEvents.mockResolvedValue({ records: [], total: 0 })
      ;(api[mutationMethod as keyof typeof api] as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('mutation failed'))
      const { default: Page } = await import(/* @vite-ignore */ modulePath)
      const host = await mount(Page, `/${path}`)
      await click(host, '删除'); await flush()
      expect(feedback.error).toHaveBeenCalledTimes(1)
      expect(feedback.error).toHaveBeenCalledWith('mutation failed')
      expect(list).toHaveBeenCalledTimes(1)
    },
  )

  it.each([
    ['tool', '@/views/tool/index.vue', 'listTools', [{ id: 1, name: 'Alpha tool', toolType: 'http', enabled: 1 }, { id: 2, name: 'Beta tool', toolType: 'builtin', enabled: 0 }], 'Alpha tool', 'Beta tool'],
    ['plugin', '@/views/plugin/index.vue', 'listPlugins', [{ id: 1, name: 'Alpha plugin', version: '1', status: 1 }, { id: 2, name: 'Beta plugin', version: '1', status: 0 }], 'Alpha plugin', 'Beta plugin'],
    ['mcp', '@/views/mcp/index.vue', 'listMcpServers', [{ id: 1, name: 'Alpha MCP', transport: 'sse', enabled: 1 }, { id: 2, name: 'Beta MCP', transport: 'stdio', enabled: 0 }], 'Alpha MCP', 'Beta MCP'],
    ['webhook', '@/views/webhook/index.vue', 'listWebhookEndpoints', [{ id: 1, name: 'Alpha hook', path: 'alpha', eventType: 'push', targetType: 'workflow', targetId: 1, status: 1 }, { id: 2, name: 'Beta hook', path: 'beta', eventType: 'pull', targetType: 'workflow', targetId: 2, status: 0 }], 'Alpha hook', 'Beta hook'],
  ])('filters the %s page and distinguishes no matches', async (path, modulePath, listMethod, rows, visible, hidden) => {
    window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })
    ;(api[listMethod as keyof typeof api] as ReturnType<typeof vi.fn>).mockResolvedValue(rows)
    api.getWebhookEvents.mockResolvedValue({ records: [], total: 0 })
    const { default: Page } = await import(/* @vite-ignore */ modulePath)
    const host = await mount(Page, `/${path}`)
    const search = host.querySelector('input[placeholder*="搜索"]') as HTMLInputElement
    expect(search).toBeTruthy()
    await input(search, 'Alpha')
    expect(host.textContent).toContain(visible)
    expect(host.textContent).not.toContain(hidden)
    await input(search, 'missing')
    expect(host.textContent).toContain('没有匹配')
  }, 15_000)

  it.each([
    ['tool', '@/views/tool/index.vue', 'listTools'],
    ['plugin', '@/views/plugin/index.vue', 'listPlugins'],
    ['mcp', '@/views/mcp/index.vue', 'listMcpServers'],
    ['webhook', '@/views/webhook/index.vue', 'listWebhookEndpoints'],
  ])('shows load error and retries the %s page successfully', async (path, modulePath, listMethod) => {
    window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })
    const list = api[listMethod as keyof typeof api] as ReturnType<typeof vi.fn>
    list.mockRejectedValueOnce(new Error('网络失败')).mockResolvedValueOnce([])
    api.getWebhookEvents.mockResolvedValue({ records: [], total: 0 })
    const { default: Page } = await import(/* @vite-ignore */ modulePath)
    const host = await mount(Page, `/${path}`)
    expect(host.textContent).toContain('网络失败')
    await click(host, '重试')
    expect(list).toHaveBeenCalledTimes(2)
    expect(host.textContent).not.toContain('网络失败')
  })

  it('keeps Tool create/edit dialogs open and delete stable when mutations reject', async () => {
    window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })
    api.listTools.mockResolvedValue([{ id: 1, name: 'Existing', toolType: 'http', endpoint: '/old', enabled: 1 }])
    const { default: ToolPage } = await import('@/views/tool/index.vue')
    const host = await mount(ToolPage, '/tool')

    await click(host, '新建工具'); const name = document.querySelector('input[placeholder*="唯一名称"]') as HTMLInputElement
    await input(name, 'New tool'); const creating = deferred(); api.addTool.mockReturnValueOnce(creating.promise)
    const createButton = await click(document, '确认创建'); expect(createButton.disabled).toBe(true)
    creating.reject(new Error('create failed')); await flush()
    expect(createButton.disabled).toBe(false); expect(document.body.textContent).toContain('新建工具'); expect(feedback.success).not.toHaveBeenCalled(); expect(api.listTools).toHaveBeenCalledTimes(1)

    await click(document, '取消'); await click(host, '编辑'); const saving = deferred(); api.updateTool.mockReturnValueOnce(saving.promise)
    const saveButton = await click(document, '保存修改'); expect(saveButton.disabled).toBe(true)
    saving.reject(new Error('update failed')); await flush()
    expect(saveButton.disabled).toBe(false); expect(document.body.textContent).toContain('编辑工具'); expect(feedback.success).not.toHaveBeenCalled()

    await click(document, '取消'); api.deleteTool.mockRejectedValueOnce(new Error('delete failed')); await click(host, '删除'); await flush()
    expect(api.deleteTool).toHaveBeenCalledWith(1); expect(feedback.success).not.toHaveBeenCalled(); expect(api.listTools).toHaveBeenCalledTimes(1)
  })

  it('keeps Plugin import open and list stable when import/delete reject', async () => {
    window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })
    api.listPlugins.mockResolvedValue([{ id: 1, name: 'Existing', version: '1', status: 1 }])
    const { default: PluginPage } = await import('@/views/plugin/index.vue')
    const host = await mount(PluginPage, '/plugin')
    await click(host, '导入 Manifest'); const importing = deferred(); api.importPluginManifest.mockReturnValueOnce(importing.promise)
    const importButton = await click(document, '导入并生成工具'); expect(importButton.disabled).toBe(true)
    importing.reject(new Error('import failed')); await flush()
    expect(importButton.disabled).toBe(false); expect(document.body.textContent).toContain('导入 Plugin Manifest'); expect(feedback.success).not.toHaveBeenCalled(); expect(api.listPlugins).toHaveBeenCalledTimes(1)
    await click(document, '取消'); api.deletePlugin.mockRejectedValueOnce(new Error('delete failed')); await click(host, '删除'); await flush()
    expect(feedback.success).not.toHaveBeenCalled(); expect(api.listPlugins).toHaveBeenCalledTimes(1)
  })

  it('keeps MCP save stable and test/delete busy settled when mutations reject', async () => {
    window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })
    api.listMcpServers.mockResolvedValue([{ id: 1, name: 'Existing', transport: 'sse', url: '/sse', enabled: 1 }])
    const { default: McpPage } = await import('@/views/mcp/index.vue')
    const host = await mount(McpPage, '/mcp')
    await click(host, '新建 MCP'); await input(document.querySelector('input[placeholder="服务器名称"]') as HTMLInputElement, 'New MCP')
    const saving = deferred(); api.addMcpServer.mockReturnValueOnce(saving.promise); const saveButton = await click(document, '确认创建'); expect(saveButton.disabled).toBe(true)
    saving.reject(new Error('save failed')); await flush(); expect(saveButton.disabled).toBe(false); expect(document.body.textContent).toContain('新建 MCP 服务器'); expect(feedback.success).not.toHaveBeenCalled()
    await click(document, '取消')
    const testing = deferred(); api.testMcpServer.mockReturnValueOnce(testing.promise); const testButton = await click(host, '测试'); expect(testButton.disabled).toBe(true)
    testing.reject(new Error('test failed')); await flush(); expect(testButton.disabled).toBe(false); expect(feedback.success).not.toHaveBeenCalled()
    api.deleteMcpServer.mockRejectedValueOnce(new Error('delete failed')); await click(host, '删除'); await flush(); expect(api.listMcpServers).toHaveBeenCalledTimes(1); expect(feedback.success).not.toHaveBeenCalled()
  })

  it('keeps Webhook create open and list stable when create/delete reject', async () => {
    window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })
    api.listWebhookEndpoints.mockResolvedValue([{ id: 1, name: 'Existing', path: 'old', eventType: 'push', targetType: 'workflow', targetId: 1, status: 1 }]); api.getWebhookEvents.mockResolvedValue({ records: [], total: 0 })
    const { default: WebhookPage } = await import('@/views/webhook/index.vue')
    const host = await mount(WebhookPage, '/webhook'); await click(host, '新建端点')
    for (const [selector, value] of [['input[placeholder="GitHub Push"]', 'Hook'], ['input[placeholder="github-push"]', 'hook'], ['input[placeholder="github.push"]', 'push'], ['input[type="password"]', 'secret'], ['input[type="number"]', '1']] as const) await input(document.querySelector(selector) as HTMLInputElement, value)
    const creating = deferred(); api.addWebhookEndpoint.mockReturnValueOnce(creating.promise); const createButton = await click(document, '创建'); expect(createButton.disabled).toBe(true)
    creating.reject(new Error('create failed')); await flush(); expect(createButton.disabled).toBe(false); expect(document.body.textContent).toContain('新建 Webhook 端点'); expect(feedback.success).not.toHaveBeenCalled()
    await click(document, '取消'); api.deleteWebhookEndpoint.mockRejectedValueOnce(new Error('delete failed')); await click(host, '删除'); await flush(); expect(api.listWebhookEndpoints).toHaveBeenCalledTimes(1); expect(feedback.success).not.toHaveBeenCalled()
  })

  it('keeps every legacy extension route reachable from the shared tabs', async () => {
    window.matchMedia = vi.fn().mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })
    api.listTools.mockResolvedValue([])
    const { default: ToolPage } = await import('@/views/tool/index.vue')
    const host = document.createElement('div'); document.body.appendChild(host)
    const Empty = { template: '<div>target</div>' }
    const router = createRouter({ history: createMemoryHistory(), routes: [
      { path: '/tool', component: ToolPage }, { path: '/plugin', component: Empty }, { path: '/mcp', component: Empty }, { path: '/webhook', component: Empty },
    ] })
    await router.push('/tool'); await router.isReady()
    const app = createApp(ToolPage); app.use(createPinia()).use(router); app.mount(host); apps.push(app); await flush()
    for (const [label, path] of [['工具', '/tool'], ['Plugin', '/plugin'], ['MCP', '/mcp'], ['Webhook', '/webhook']] as const) {
      expect([...host.querySelectorAll('button')].some(button => button.textContent?.trim() === label)).toBe(true)
      expect(router.resolve(path).matched.length).toBe(1)
      expect(router.resolve(path).path).toBe(path)
    }
  })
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

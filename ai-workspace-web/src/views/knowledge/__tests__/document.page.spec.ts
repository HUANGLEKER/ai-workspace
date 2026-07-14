import { createApp, nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  listDocuments: vi.fn(),
  rebuildRag: vi.fn(),
  deleteDocument: vi.fn(),
  confirm: vi.fn(),
  replace: vi.fn(),
  push: vi.fn(),
  routeState: { query: { kbId: '42', kbName: '产品知识库' } },
  setRouteQuery: undefined as undefined | ((query: { kbId: string, kbName: string }) => void),
  toastWarning: vi.fn()
}))

vi.hoisted(() => {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined })
  })
})

vi.mock('@/api/kb', () => ({
  listDocuments: mocks.listDocuments,
  rebuildRag: mocks.rebuildRag,
  deleteDocument: mocks.deleteDocument
}))
vi.mock('vue-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vue-router')>()
  const { reactive } = await import('vue')
  const route = reactive(mocks.routeState)
  mocks.setRouteQuery = query => { route.query = query }
  return {
    ...actual,
    useRoute: () => route,
    useRouter: () => ({ replace: mocks.replace, push: mocks.push })
  }
})
vi.mock('@/components/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/ui')>()
  const { defineComponent } = await import('vue')
  return {
    ...actual,
    confirm: mocks.confirm,
    toast: { warning: mocks.toastWarning, success: vi.fn(), error: vi.fn() },
    AppTooltip: defineComponent({ template: '<div><slot /></div>' })
  }
})

import DocumentPage from '../document/index.vue'

const apps: Array<ReturnType<typeof createApp>> = []

async function flush() {
  await Promise.resolve()
  await Promise.resolve()
  await nextTick()
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.setRouteQuery!({ kbId: '42', kbName: '产品知识库' })
  mocks.listDocuments.mockResolvedValue({
    records: [{ id: 7, kbId: 42, fileName: 'failed.pdf', filePath: '', fileSize: 1024, fileType: 'pdf', status: 'FAILED', createTime: '2026-07-13T10:00:00+08:00' }],
    total: 1
  })
})

afterEach(() => {
  apps.splice(0).forEach((app) => app.unmount())
  document.body.innerHTML = ''
})

describe('knowledge document rebuild semantics', () => {
  it('does not present whole-library rebuild as a failed-row retry', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const app = createApp(DocumentPage)
    app.mount(host)
    apps.push(app)
    await flush()

    expect(host.textContent).toContain('处理失败')
    expect([...host.querySelectorAll('button')].some((button) => button.textContent?.trim() === '重试')).toBe(false)
    const rebuild = [...host.querySelectorAll('button')].find((button) => button.textContent?.includes('重建全部文档'))
    expect(rebuild).toBeTruthy()
    mocks.confirm.mockResolvedValue(false)
    rebuild!.click()
    await flush()
    expect(mocks.confirm).toHaveBeenCalledWith(expect.objectContaining({
      title: '重建全部文档',
      message: expect.stringContaining('所有文档'),
      confirmText: '确认重建全部'
    }))
    expect(mocks.rebuildRag).not.toHaveBeenCalled()
  })

  it('reloads the new knowledge base and ignores the stale route response', async () => {
    let resolveOld!: (value: { records: never[], total: number }) => void
    const oldRequest = new Promise<{ records: never[], total: number }>(resolve => { resolveOld = resolve })
    mocks.listDocuments.mockReturnValueOnce(oldRequest).mockResolvedValueOnce({ records: [], total: 0 })
    const host = document.createElement('div')
    document.body.appendChild(host)
    const app = createApp(DocumentPage)
    app.mount(host)
    apps.push(app)
    await flush()

    mocks.setRouteQuery!({ kbId: '84', kbName: '新知识库' })
    await flush()
    expect(mocks.listDocuments).toHaveBeenLastCalledWith({ kbId: 84, page: 1, size: 10 })
    expect(host.textContent).toContain('知识库：新知识库')

    resolveOld({ records: [], total: 99 })
    await flush()
    expect(host.textContent).toContain('全部共 0 篇')
  })

  it.each(['invalid', '0', '-1', '1.5'])('does not request invalid kbId %s and gives explicit feedback', async (kbId) => {
    mocks.setRouteQuery!({ kbId, kbName: '' })
    const host = document.createElement('div')
    document.body.appendChild(host)
    const app = createApp(DocumentPage)
    app.mount(host)
    apps.push(app)
    await flush()
    expect(mocks.listDocuments).not.toHaveBeenCalled()
    expect(host.textContent).toContain('未指定有效知识库')
    expect(host.textContent).not.toContain('上传文档')
    const rebuild = [...host.querySelectorAll('button')].find(button => button.textContent?.includes('重建全部文档'))
    expect((rebuild as HTMLButtonElement).disabled).toBe(true)
  })

  it('cancels rebuild when the route changes while confirmation is open', async () => {
    let resolveConfirm!: (value: boolean) => void
    mocks.confirm.mockReturnValue(new Promise<boolean>(resolve => { resolveConfirm = resolve }))
    const host = document.createElement('div')
    document.body.appendChild(host)
    const app = createApp(DocumentPage)
    app.mount(host)
    apps.push(app)
    await flush()
    const rebuild = [...host.querySelectorAll('button')].find(button => button.textContent?.includes('重建全部文档'))
    rebuild!.click()
    await flush()
    mocks.setRouteQuery!({ kbId: '84', kbName: '新知识库' })
    resolveConfirm(true)
    await flush()
    expect(mocks.rebuildRag).not.toHaveBeenCalled()
    expect(mocks.toastWarning).toHaveBeenCalledWith('知识库已切换，操作已取消')
  })

  it('cancels deletion when the route changes while confirmation is open', async () => {
    let resolveConfirm!: (value: boolean) => void
    mocks.confirm.mockReturnValue(new Promise<boolean>(resolve => { resolveConfirm = resolve }))
    const host = document.createElement('div')
    document.body.appendChild(host)
    const app = createApp(DocumentPage)
    app.mount(host)
    apps.push(app)
    await flush()
    const remove = [...host.querySelectorAll('button')].find(button => button.textContent?.trim() === '删除')
    remove!.click()
    await flush()
    mocks.setRouteQuery!({ kbId: '84', kbName: '新知识库' })
    resolveConfirm(true)
    await flush()
    expect(mocks.deleteDocument).not.toHaveBeenCalled()
    expect(mocks.toastWarning).toHaveBeenCalledWith('知识库已切换，操作已取消')
  })

  it('keeps load errors distinct from an empty current page and retries', async () => {
    mocks.listDocuments.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ records: [], total: 0 })
    const host = document.createElement('div')
    document.body.appendChild(host)
    const app = createApp(DocumentPage)
    app.mount(host)
    apps.push(app)
    await flush()
    expect(host.textContent).toContain('文档加载失败')
    expect(host.textContent).not.toContain('当前页暂无匹配文档')

    const retry = [...host.querySelectorAll('button')].find(button => button.textContent?.includes('重试加载'))
    retry!.click()
    await flush()
    expect(mocks.listDocuments).toHaveBeenCalledTimes(2)
    expect(host.textContent).not.toContain('文档加载失败')
  })

  it('states that metrics and filters describe only the current page', async () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const app = createApp(DocumentPage)
    app.mount(host)
    apps.push(app)
    await flush()
    expect(host.textContent).toContain('本页文档')
    expect(host.textContent).toContain('筛选仅作用于当前页')
  })

  it('settles loading and ignores a pending valid response after route becomes invalid', async () => {
    let resolveOld!: (value: { records: Array<Record<string, unknown>>, total: number }) => void
    mocks.listDocuments.mockReturnValue(new Promise(resolve => { resolveOld = resolve }))
    const host = document.createElement('div')
    document.body.appendChild(host)
    const app = createApp(DocumentPage)
    app.mount(host)
    apps.push(app)
    await flush()
    const refresh = [...host.querySelectorAll('button')].find(button => button.textContent?.includes('刷新状态')) as HTMLButtonElement
    expect(refresh.disabled).toBe(true)

    mocks.setRouteQuery!({ kbId: 'invalid', kbName: '' })
    await flush()
    expect(refresh.disabled).toBe(false)
    resolveOld({ records: [{ id: 9, fileName: 'stale.pdf' }], total: 1 })
    await flush()
    expect(host.textContent).not.toContain('stale.pdf')
    expect(host.textContent).toContain('未指定有效知识库')
  })
})

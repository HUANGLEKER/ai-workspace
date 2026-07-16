import { createApp, nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  listKnowledgeBases: vi.fn(),
  listDocuments: vi.fn()
}))

vi.hoisted(() => {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined })
  })
})

vi.mock('@/api/kb', () => ({
  listKnowledgeBases: mocks.listKnowledgeBases,
  listDocuments: mocks.listDocuments,
  createKnowledgeBase: vi.fn(),
  updateKnowledgeBase: vi.fn(),
  deleteKnowledgeBase: vi.fn()
}))
vi.mock('vue-router', async (importOriginal) => ({
  ...await importOriginal<typeof import('vue-router')>(),
  useRouter: () => ({ push: vi.fn() })
}))

import BasePage from '../base/index.vue'

const apps: Array<ReturnType<typeof createApp>> = []
const knowledgeBases = [
  { id: 1, kbName: '知识库 A', description: '', createTime: '2026-07-13T10:00:00+08:00' },
  { id: 2, kbName: '知识库 B', description: '', createTime: '2026-07-13T10:00:00+08:00' }
]

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

async function flush() {
  await Promise.resolve()
  await Promise.resolve()
  await nextTick()
}

async function mountPage() {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const app = createApp(BasePage)
  app.mount(host)
  apps.push(app)
  await flush()
  return host
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.listKnowledgeBases.mockResolvedValue(knowledgeBases)
})

afterEach(() => {
  apps.splice(0).forEach(app => app.unmount())
  document.body.innerHTML = ''
})

describe('knowledge base preview consistency', () => {
  it('keeps only the latest preview when A resolves after B', async () => {
    const a = deferred<{ records: Array<Record<string, unknown>>, total: number }>()
    const b = deferred<{ records: Array<Record<string, unknown>>, total: number }>()
    mocks.listDocuments.mockImplementation(({ kbId }: { kbId: number }) => kbId === 1 ? a.promise : b.promise)
    const host = await mountPage()

    const selectButtons = [...host.querySelectorAll('button')].filter(button => button.textContent?.includes('选择查看文档'))
    selectButtons[0]!.click()
    selectButtons[1]!.click()
    b.resolve({ records: [{ id: 22, fileName: 'B-latest.pdf', status: 'DONE', createTime: '' }], total: 1 })
    await flush()
    a.resolve({ records: [{ id: 11, fileName: 'A-stale.pdf', status: 'FAILED', createTime: '' }], total: 1 })
    await flush()

    expect(host.textContent).toContain('B-latest.pdf')
    expect(host.textContent).not.toContain('A-stale.pdf')
  })

  it('shows list failure separately from empty and retries', async () => {
    mocks.listKnowledgeBases.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(knowledgeBases)
    const host = await mountPage()
    expect(host.textContent).toContain('知识库加载失败')
    expect(host.textContent).not.toContain('暂无知识库')

    const retry = [...host.querySelectorAll('button')].find(button => button.textContent?.includes('重试加载'))
    retry!.click()
    await flush()
    expect(mocks.listKnowledgeBases).toHaveBeenCalledTimes(2)
    expect(host.textContent).toContain('知识库 A')
  })

  it('shows preview failure separately from the empty preview', async () => {
    mocks.listDocuments.mockRejectedValue(new Error('offline'))
    const host = await mountPage()
    const select = [...host.querySelectorAll('button')].find(button => button.textContent?.includes('选择查看文档'))
    select!.click()
    await flush()
    expect(host.textContent).toContain('文档预览加载失败')
    expect(host.textContent).not.toContain('当前知识库暂无文档')
  })

  it('labels preview metrics as a recent sample rather than whole-library health', async () => {
    const host = await mountPage()
    expect(host.textContent).toContain('最近文档样本')
    expect(host.textContent).toContain('最近 10 篇')
    expect(host.textContent).not.toContain('当前文档')
  })

  it('invalidates a pending preview when refresh removes the selected knowledge base', async () => {
    const preview = deferred<{ records: Array<Record<string, unknown>>, total: number }>()
    mocks.listDocuments.mockReturnValue(preview.promise)
    mocks.listKnowledgeBases.mockResolvedValueOnce(knowledgeBases).mockResolvedValueOnce([knowledgeBases[1]])
    const host = await mountPage()
    const select = [...host.querySelectorAll('button')].find(button => button.textContent?.includes('选择查看文档'))
    select!.click()
    const refresh = [...host.querySelectorAll('button')].find(button => button.textContent?.trim() === '刷新')
    refresh!.click()
    await flush()
    preview.resolve({ records: [{ id: 11, fileName: 'removed-kb.pdf', status: 'DONE', createTime: '' }], total: 1 })
    await flush()
    expect(host.textContent).not.toContain('removed-kb.pdf')
  })

  it('keeps only the latest list when an older refresh resolves last', async () => {
    const oldList = deferred<typeof knowledgeBases>()
    const latestList = deferred<typeof knowledgeBases>()
    const host = await mountPage()
    mocks.listKnowledgeBases.mockReturnValueOnce(oldList.promise).mockReturnValueOnce(latestList.promise)
    const refresh = [...host.querySelectorAll('button')].find(button => button.textContent?.trim() === '刷新')
    refresh!.click()
    refresh!.click()
    latestList.resolve([knowledgeBases[1]])
    await flush()
    oldList.resolve(knowledgeBases)
    await flush()
    expect(host.textContent).toContain('知识库 B')
    expect(host.textContent).not.toContain('知识库 A')
  })

  it('exposes the selected knowledge base visually and with aria-pressed', async () => {
    mocks.listDocuments.mockResolvedValue({ records: [], total: 0 })
    const host = await mountPage()
    const select = [...host.querySelectorAll('button')].find(button => button.textContent?.includes('选择查看文档')) as HTMLButtonElement
    select.click()
    await flush()
    expect(select.getAttribute('aria-pressed')).toBe('true')
    expect(select.textContent).toContain('已选择')
  })
})

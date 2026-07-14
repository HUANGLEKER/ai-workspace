import { createApp, nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  pageMemories: vi.fn(), getMemory: vi.fn(), addMemory: vi.fn(), updateMemory: vi.fn(),
  disableMemory: vi.fn(), deleteMemory: vi.fn()
}))

vi.hoisted(() => Object.defineProperty(window, 'matchMedia', {
  configurable: true,
  value: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined })
}))

vi.mock('@/api/memory', () => mocks)
import MemoryPage from '../index.vue'

const apps: Array<ReturnType<typeof createApp>> = []
const first = { id: 1, memoryType: 'preference', scopeType: 'global', title: '中文偏好', content: '使用中文', status: 1 }
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(res => { resolve = res }); return { promise, resolve } }
async function flush() { await Promise.resolve(); await Promise.resolve(); await nextTick() }
async function mountPage() { const host = document.createElement('div'); document.body.appendChild(host); const app = createApp(MemoryPage); app.mount(host); apps.push(app); await flush(); return host }

beforeEach(() => { vi.clearAllMocks(); mocks.pageMemories.mockResolvedValue({ records: [first], total: 1 }); mocks.getMemory.mockResolvedValue(first) })
afterEach(() => { apps.splice(0).forEach(app => app.unmount()); document.body.innerHTML = '' })

describe('memory page', () => {
  it('keeps only the latest list result when an older search resolves last', async () => {
    const host = await mountPage()
    const oldResult = deferred<{ records: typeof first[]; total: number }>()
    const newResult = deferred<{ records: typeof first[]; total: number }>()
    mocks.pageMemories.mockReturnValueOnce(oldResult.promise).mockReturnValueOnce(newResult.promise)
    const search = [...host.querySelectorAll('button')].find(button => button.textContent?.trim() === '搜索')!
    search.click(); search.click()
    newResult.resolve({ records: [{ ...first, id: 2, title: '最新结果' }], total: 1 }); await flush()
    oldResult.resolve({ records: [{ ...first, id: 3, title: '过期结果' }], total: 1 }); await flush()
    expect(host.textContent).toContain('最新结果')
    expect(host.textContent).not.toContain('过期结果')
  })

  it('shows list failure separately from empty and retries', async () => {
    mocks.pageMemories.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ records: [first], total: 1 })
    const host = await mountPage()
    expect(host.textContent).toContain('记忆列表加载失败')
    expect(host.textContent).not.toContain('没有符合条件的记忆')
    ;[...host.querySelectorAll('button')].find(button => button.textContent?.includes('重试'))!.click()
    await flush()
    expect(host.textContent).toContain('中文偏好')
  })

  it('opens a real detail panel and renders the selected server record', async () => {
    const host = await mountPage()
    host.querySelector<HTMLButtonElement>('[aria-label="查看记忆：中文偏好"]')!.click()
    await flush()
    expect(mocks.getMemory).toHaveBeenCalledWith(1)
    expect(document.body.textContent).toContain('记忆详情')
    expect(document.body.textContent).toContain('使用中文')
  })
})

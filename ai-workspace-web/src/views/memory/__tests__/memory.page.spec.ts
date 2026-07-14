import { createApp, nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  pageMemories: vi.fn(), getMemory: vi.fn(), addMemory: vi.fn(), updateMemory: vi.fn(),
  disableMemory: vi.fn(), deleteMemory: vi.fn(), mobile: false
}))

vi.hoisted(() => Object.defineProperty(window, 'matchMedia', {
  configurable: true,
  value: () => ({ matches: mocks.mobile, addEventListener: () => undefined, removeEventListener: () => undefined })
}))

vi.mock('@/api/memory', () => mocks)
import MemoryPage from '../index.vue'

const apps: Array<ReturnType<typeof createApp>> = []
const first = { id: 1, memoryType: 'session', scopeType: 'chat', title: '中文偏好', content: '使用中文', sourceType: 'chat', sourceId: 42, confidence: 0.8, status: 1 }
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(res => { resolve = res }); return { promise, resolve } }
async function flush() { await Promise.resolve(); await Promise.resolve(); await nextTick() }
async function mountPage() { const host = document.createElement('div'); document.body.appendChild(host); const app = createApp(MemoryPage); app.mount(host); apps.push(app); await flush(); return host }

beforeEach(() => { vi.clearAllMocks(); mocks.mobile = false; mocks.pageMemories.mockResolvedValue({ records: [first], total: 1 }); mocks.getMemory.mockResolvedValue(first) })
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
    expect(document.body.querySelector('[aria-label="固定记忆详情"]')).toBeNull()
  })

  it('preserves extracted memory source fields when editing and sends no unknown fields', async () => {
    const host = await mountPage()
    host.querySelector<HTMLButtonElement>('[aria-label="查看记忆：中文偏好"]')!.click(); await flush()
    ;[...document.body.querySelectorAll('button')].find(button => button.textContent?.trim() === '编辑')!.click(); await flush()
    ;[...document.body.querySelectorAll('button')].find(button => button.textContent?.includes('保存修改'))!.click(); await flush()
    expect(mocks.updateMemory).toHaveBeenCalledWith(1, {
      title: '中文偏好', content: '使用中文', memoryType: 'session', scopeType: 'chat',
      confidence: 0.8, sourceType: 'chat', sourceId: 42
    })
  })

  it('keeps the edit panel open when update fails instead of reporting success', async () => {
    mocks.updateMemory.mockRejectedValue(new Error('offline'))
    const host = await mountPage()
    host.querySelector<HTMLButtonElement>('[aria-label="查看记忆：中文偏好"]')!.click(); await flush()
    ;[...document.body.querySelectorAll('button')].find(button => button.textContent?.trim() === '编辑')!.click(); await flush()
    ;[...document.body.querySelectorAll('button')].find(button => button.textContent?.includes('保存修改'))!.click(); await flush()
    expect(document.body.textContent).toContain('编辑记忆')
    expect(mocks.pageMemories).toHaveBeenCalledTimes(1)
  })

  it('uses a full-width drawer on mobile and moves focus inside it', async () => {
    mocks.mobile = true
    const host = await mountPage()
    host.querySelector<HTMLButtonElement>('[aria-label="查看记忆：中文偏好"]')!.focus()
    host.querySelector<HTMLButtonElement>('[aria-label="查看记忆：中文偏好"]')!.click(); await flush()
    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]')!
    expect(dialog.className).toContain('w-full')
    expect(dialog.contains(document.activeElement)).toBe(true)
  })

  it('ignores a late detail result after switching selection', async () => {
    const second = { ...first, id: 2, title: '第二条', content: '最新详情', sourceId: 43 }
    mocks.pageMemories.mockResolvedValue({ records: [first, second], total: 2 })
    const oldDetail = deferred<typeof first>(), latestDetail = deferred<typeof second>()
    mocks.getMemory.mockReturnValueOnce(oldDetail.promise).mockReturnValueOnce(latestDetail.promise)
    const host = await mountPage()
    host.querySelector<HTMLButtonElement>('[aria-label="查看记忆：中文偏好"]')!.click()
    host.querySelector<HTMLButtonElement>('[aria-label="查看记忆：第二条"]')!.click()
    latestDetail.resolve(second); await flush()
    oldDetail.resolve({ ...first, content: '过期详情' }); await flush()
    expect(document.body.textContent).toContain('最新详情')
    expect(document.body.textContent).not.toContain('过期详情')
  })

  it('does not reopen or update UI after close and unmount while detail is pending', async () => {
    const pending = deferred<typeof first>(); mocks.getMemory.mockReturnValue(pending.promise)
    const host = await mountPage()
    host.querySelector<HTMLButtonElement>('[aria-label="查看记忆：中文偏好"]')!.click(); await flush()
    ;(document.body.querySelector('[aria-label="关闭记忆详情"]') as HTMLButtonElement).click(); await flush()
    expect(document.body.querySelector('[role="dialog"]')).toBeNull()
    apps.pop()!.unmount(); host.remove()
    pending.resolve(first); await flush()
    expect(document.body.querySelector('[role="dialog"]')).toBeNull()
  })
})

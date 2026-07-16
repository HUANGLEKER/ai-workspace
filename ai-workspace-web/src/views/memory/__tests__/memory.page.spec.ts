import { createApp, nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  pageMemories: vi.fn(), getMemory: vi.fn(), addMemory: vi.fn(), updateMemory: vi.fn(),
  disableMemory: vi.fn(), deleteMemory: vi.fn(), mobile: false, confirm: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() }
}))

vi.hoisted(() => Object.defineProperty(window, 'matchMedia', {
  configurable: true,
  value: () => ({ matches: mocks.mobile, addEventListener: () => undefined, removeEventListener: () => undefined })
}))

vi.mock('@/api/memory', () => mocks)
vi.mock('@/components/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/ui')>()
  const { defineComponent, h } = await import('vue')
  return {
    ...actual,
    confirm: mocks.confirm,
    toast: mocks.toast,
    AppSelect: defineComponent({
      props: ['modelValue', 'options'], emits: ['update:modelValue', 'change'],
      setup(props, { emit }) { return () => h('select', { value: props.modelValue, onChange: (event: Event) => { const value = (event.target as HTMLSelectElement).value; emit('update:modelValue', value); emit('change', value) } }, props.options.map((option: { label: string; value: string | number }) => h('option', { value: option.value }, option.label))) }
    }),
    AppPagination: defineComponent({
      props: ['page', 'size', 'total'], emits: ['update:page', 'update:size', 'change'],
      setup(_props, { emit }) { return () => h('button', { 'data-set-page': '3', onClick: () => { emit('update:page', 3); emit('change') } }, '第 3 页') }
    })
  }
})
import MemoryPage from '../index.vue'

const apps: Array<ReturnType<typeof createApp>> = []
const first = { id: 1, memoryType: 'session', scopeType: 'chat', title: '中文偏好', content: '使用中文', sourceType: 'chat', sourceId: 42, confidence: 0.8, status: 1 }
function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}
async function flush() { await Promise.resolve(); await Promise.resolve(); await nextTick() }
async function mountPage() { const host = document.createElement('div'); document.body.appendChild(host); const app = createApp(MemoryPage); app.mount(host); apps.push(app); await flush(); return host }

beforeEach(() => { vi.clearAllMocks(); mocks.mobile = false; mocks.confirm.mockResolvedValue(true); mocks.pageMemories.mockResolvedValue({ records: [first], total: 1 }); mocks.getMemory.mockResolvedValue(first) })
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
    expect(mocks.toast.error).toHaveBeenCalledTimes(1)
    expect(mocks.toast.error).toHaveBeenCalledWith('更新失败，请重试')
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

  it('creates with a strict payload, closes the panel, reloads and reports success', async () => {
    mocks.addMemory.mockResolvedValue(undefined)
    const host = await mountPage()
    ;[...host.querySelectorAll('button')].find(button => button.textContent?.includes('新建记忆'))!.click(); await flush()
    const dialog = document.body.querySelector('[role="dialog"]')!
    const title = dialog.querySelector<HTMLInputElement>('input[placeholder="一句话标题"]')!
    const content = dialog.querySelector<HTMLTextAreaElement>('textarea')!
    title.value = '新记忆'; title.dispatchEvent(new Event('input', { bubbles: true }))
    content.value = '新内容'; content.dispatchEvent(new Event('input', { bubbles: true }))
    ;[...dialog.querySelectorAll('button')].find(button => button.textContent?.includes('确认创建'))!.click(); await flush()
    expect(mocks.addMemory).toHaveBeenCalledWith({ title: '新记忆', content: '新内容', memoryType: 'preference', scopeType: 'global' })
    expect(document.body.querySelector('[role="dialog"]')).toBeNull()
    expect(mocks.pageMemories).toHaveBeenCalledTimes(2)
    expect(mocks.toast.success).toHaveBeenCalledWith('创建成功')
  })

  it('keeps create open and does not reload or report success when create fails', async () => {
    mocks.addMemory.mockRejectedValue(new Error('offline'))
    const host = await mountPage()
    ;[...host.querySelectorAll('button')].find(button => button.textContent?.includes('新建记忆'))!.click(); await flush()
    const dialog = document.body.querySelector('[role="dialog"]')!
    const content = dialog.querySelector<HTMLTextAreaElement>('textarea')!
    content.value = '新内容'; content.dispatchEvent(new Event('input', { bubbles: true }))
    ;[...dialog.querySelectorAll('button')].find(button => button.textContent?.includes('确认创建'))!.click(); await flush()
    expect(document.body.textContent).toContain('新建记忆')
    expect(mocks.pageMemories).toHaveBeenCalledTimes(1)
    expect(mocks.toast.success).not.toHaveBeenCalled()
    expect(mocks.toast.error).toHaveBeenCalledWith('创建失败，请重试')
    expect(mocks.toast.error).toHaveBeenCalledTimes(1)
  })

  it.each(['resolve', 'reject'] as const)('has no mutation side effects after unmount when create %s', async outcome => {
    const pending = deferred<void>()
    mocks.addMemory.mockReturnValue(pending.promise)
    const host = await mountPage()
    ;[...host.querySelectorAll('button')].find(button => button.textContent?.includes('新建记忆'))!.click(); await flush()
    const dialog = document.body.querySelector('[role="dialog"]')!
    const content = dialog.querySelector<HTMLTextAreaElement>('textarea')!
    content.value = '新内容'; content.dispatchEvent(new Event('input', { bubbles: true }))
    ;[...dialog.querySelectorAll('button')].find(button => button.textContent?.includes('确认创建'))!.click(); await flush()
    apps.pop()!.unmount(); host.remove()
    if (outcome === 'resolve') pending.resolve(undefined)
    else pending.reject(new Error('offline'))
    await flush()
    expect(mocks.toast.success).not.toHaveBeenCalled()
    expect(mocks.toast.error).not.toHaveBeenCalled()
    expect(mocks.pageMemories).toHaveBeenCalledTimes(1)
  })

  it('disables under the enabled filter, closes and reloads on success', async () => {
    mocks.disableMemory.mockResolvedValue(undefined)
    mocks.pageMemories
      .mockResolvedValueOnce({ records: [first], total: 1 })
      .mockResolvedValueOnce({ records: [first], total: 1 })
      .mockResolvedValueOnce({ records: [], total: 0 })
    const host = await mountPage()
    const status = host.querySelectorAll('select')[1] as HTMLSelectElement
    status.value = '1'; status.dispatchEvent(new Event('change', { bubbles: true })); await flush()
    host.querySelector<HTMLButtonElement>('[aria-label="查看记忆：中文偏好"]')!.click(); await flush()
    ;[...document.body.querySelectorAll('button')].find(button => button.textContent?.trim() === '禁用')!.click(); await flush(); await flush()
    expect(mocks.disableMemory).toHaveBeenCalledWith(1)
    expect(mocks.pageMemories).toHaveBeenLastCalledWith(expect.objectContaining({ page: 1, size: 12, status: 1 }))
    expect(host.textContent).toContain('当前结果')
    expect(host.textContent).toContain('没有符合条件的记忆')
    expect(document.body.querySelector('[role="dialog"]')).toBeNull()
    expect(mocks.toast.success).toHaveBeenCalledWith('已禁用')
  })

  it('keeps detail open and does not reload or report success when disable fails', async () => {
    mocks.disableMemory.mockRejectedValue(new Error('offline'))
    const host = await mountPage()
    host.querySelector<HTMLButtonElement>('[aria-label="查看记忆：中文偏好"]')!.click(); await flush()
    ;[...document.body.querySelectorAll('button')].find(button => button.textContent?.trim() === '禁用')!.click(); await flush()
    expect(document.body.textContent).toContain('记忆详情')
    expect(mocks.pageMemories).toHaveBeenCalledTimes(1)
    expect(mocks.toast.success).not.toHaveBeenCalled()
    expect(mocks.toast.error).toHaveBeenCalledWith('禁用失败，请重试')
    expect(mocks.toast.error).toHaveBeenCalledTimes(1)
  })

  it('coalesces repeated disable clicks before confirm and API resolution', async () => {
    const confirmation = deferred<boolean>()
    const mutation = deferred<void>()
    mocks.confirm.mockReturnValue(confirmation.promise)
    mocks.disableMemory.mockReturnValue(mutation.promise)
    const host = await mountPage()
    host.querySelector<HTMLButtonElement>('[aria-label="查看记忆：中文偏好"]')!.click(); await flush()
    const disable = [...document.body.querySelectorAll('button')].find(button => button.textContent?.trim() === '禁用')!
    disable.click(); disable.click(); await flush()
    expect(mocks.confirm).toHaveBeenCalledTimes(1)
    confirmation.resolve(true); await flush()
    expect(mocks.disableMemory).toHaveBeenCalledTimes(1)
    mutation.resolve(undefined); await flush()
  })

  it('has no danger mutation side effects after unmount on rejection', async () => {
    const pending = deferred<void>()
    mocks.disableMemory.mockReturnValue(pending.promise)
    const host = await mountPage()
    host.querySelector<HTMLButtonElement>('[aria-label="查看记忆：中文偏好"]')!.click(); await flush()
    ;[...document.body.querySelectorAll('button')].find(button => button.textContent?.trim() === '禁用')!.click(); await flush()
    apps.pop()!.unmount(); host.remove()
    pending.reject(new Error('offline')); await flush()
    expect(mocks.toast.success).not.toHaveBeenCalled()
    expect(mocks.toast.error).not.toHaveBeenCalled()
    expect(mocks.pageMemories).toHaveBeenCalledTimes(1)
  })

  it('converges from page 3 to page 2 after deleting the last record', async () => {
    mocks.pageMemories.mockResolvedValue({ records: [first], total: 25 })
    mocks.deleteMemory.mockResolvedValue(undefined)
    const host = await mountPage()
    host.querySelector<HTMLButtonElement>('[data-set-page="3"]')!.click(); await flush()
    host.querySelector<HTMLButtonElement>('[aria-label="查看记忆：中文偏好"]')!.click(); await flush()
    ;[...document.body.querySelectorAll('button')].find(button => button.textContent?.trim() === '删除')!.click(); await flush()
    expect(mocks.deleteMemory).toHaveBeenCalledWith(1)
    expect(mocks.pageMemories).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2, size: 12 }))
    expect(mocks.toast.success).toHaveBeenCalledWith('删除成功')
  })

  it('reports an online delete failure exactly once and keeps detail open', async () => {
    mocks.deleteMemory.mockRejectedValue(new Error('offline'))
    const host = await mountPage()
    host.querySelector<HTMLButtonElement>('[aria-label="查看记忆：中文偏好"]')!.click(); await flush()
    ;[...document.body.querySelectorAll('button')].find(button => button.textContent?.trim() === '删除')!.click(); await flush()
    expect(document.body.textContent).toContain('记忆详情')
    expect(mocks.pageMemories).toHaveBeenCalledTimes(1)
    expect(mocks.toast.error).toHaveBeenCalledTimes(1)
    expect(mocks.toast.error).toHaveBeenCalledWith('删除失败，请重试')
  })
})

import { createApp, defineComponent, h, nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  listFiles: vi.fn(), deleteFile: vi.fn(), getFileUrl: vi.fn(), confirm: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() }
}))

vi.hoisted(() => Object.defineProperty(window, 'matchMedia', {
  configurable: true,
  value: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined })
}))

vi.mock('@/api/file', () => ({ listFiles: mocks.listFiles, deleteFile: mocks.deleteFile, getFileUrl: mocks.getFileUrl }))
vi.mock('@/stores/auth', () => ({ useAuthStore: () => ({ userInfo: { nickname: '测试用户' } }) }))
vi.mock('@/components/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/ui')>()
  return {
    ...actual,
    confirm: mocks.confirm,
    toast: mocks.toast,
    AppUpload: defineComponent({
      props: ['action', 'multiple', 'accept'], emits: ['success', 'error'],
      setup(_props, { emit, slots }) { return () => h('div', [slots.default?.(), h('button', { 'data-upload-success': '', onClick: () => emit('success', new File(['x'], 'x.txt')) }, '模拟上传成功')]) }
    }),
    AppPagination: defineComponent({
      props: ['page', 'size', 'total'], emits: ['update:page', 'update:size', 'change'],
      setup(_props, { emit }) { return () => h('button', { 'data-set-page': '3', onClick: () => { emit('update:page', 3); emit('change') } }, '第 3 页') }
    })
  }
})
import FilePage from '../index.vue'

const apps: Array<ReturnType<typeof createApp>> = []
const file = { id: 1, fileName: '报告.pdf', fileType: 'pdf', fileSize: 2048, uploadBy: 2, createTime: '2026-07-15T10:00:00Z' }
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(res => { resolve = res }); return { promise, resolve } }
async function flush() { await Promise.resolve(); await Promise.resolve(); await nextTick() }
async function mountPage() { const host = document.createElement('div'); document.body.appendChild(host); const app = createApp(FilePage); app.mount(host); apps.push(app); await flush(); return host }

beforeEach(() => {
  vi.clearAllMocks(); mocks.confirm.mockResolvedValue(true)
  mocks.listFiles.mockResolvedValue({ records: [file], total: 1 })
  mocks.deleteFile.mockResolvedValue(undefined); mocks.getFileUrl.mockResolvedValue('https://files.test/signed')
  vi.spyOn(window, 'open').mockReturnValue({} as Window)
})
afterEach(() => { apps.splice(0).forEach(app => app.unmount()); document.body.innerHTML = ''; vi.restoreAllMocks() })

describe('file page', () => {
  it('keeps only the latest refresh result', async () => {
    const host = await mountPage(); const oldResult = deferred<{ records: typeof file[]; total: number }>(); const latest = deferred<{ records: typeof file[]; total: number }>()
    mocks.listFiles.mockReturnValueOnce(oldResult.promise).mockReturnValueOnce(latest.promise)
    const refresh = [...host.querySelectorAll('button')].find(button => button.textContent?.includes('刷新'))!
    refresh.click(); refresh.click(); latest.resolve({ records: [{ ...file, id: 2, fileName: '最新.txt' }], total: 1 }); await flush(); oldResult.resolve({ records: [{ ...file, id: 3, fileName: '过期.txt' }], total: 1 }); await flush()
    expect(host.textContent).toContain('最新.txt'); expect(host.textContent).not.toContain('过期.txt')
  })

  it('shows a real load error separately from empty and retries', async () => {
    mocks.listFiles.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ records: [file], total: 1 })
    const host = await mountPage(); expect(host.textContent).toContain('文件列表加载失败'); expect(host.textContent).not.toContain('暂无文件')
    ;[...host.querySelectorAll('button')].find(button => button.textContent?.includes('重试'))!.click(); await flush(); expect(host.textContent).toContain('报告.pdf')
  })

  it('refreshes after upload success without accepting stale data', async () => {
    const host = await mountPage(); host.querySelector<HTMLButtonElement>('[data-upload-success]')!.click(); await flush()
    expect(mocks.listFiles).toHaveBeenCalledTimes(2); expect(mocks.toast.success).toHaveBeenCalledWith('上传成功')
  })

  it('reports missing signed URLs and popup blocking as download failures', async () => {
    mocks.getFileUrl.mockResolvedValueOnce(''); const host = await mountPage()
    ;[...host.querySelectorAll('button')].find(button => button.textContent?.trim() === '下载')!.click(); await flush()
    expect(window.open).not.toHaveBeenCalled(); expect(mocks.toast.error).toHaveBeenCalledWith('下载失败，请重试')
    mocks.getFileUrl.mockResolvedValueOnce('https://files.test/signed'); vi.mocked(window.open).mockReturnValueOnce(null)
    ;[...host.querySelectorAll('button')].find(button => button.textContent?.trim() === '下载')!.click(); await flush()
    expect(mocks.toast.error).toHaveBeenCalledTimes(2)
  })

  it('converges page and prevents duplicate deletes', async () => {
    mocks.listFiles.mockResolvedValue({ records: [file], total: 21 }); const pending = deferred<void>(); mocks.deleteFile.mockReturnValue(pending.promise)
    const host = await mountPage(); host.querySelector<HTMLButtonElement>('[data-set-page="3"]')!.click(); await flush()
    const remove = [...host.querySelectorAll('button')].find(button => button.textContent?.trim() === '删除')!; remove.click(); remove.click(); await flush()
    expect(mocks.deleteFile).toHaveBeenCalledTimes(1); pending.resolve(); await flush(); await flush()
    expect(mocks.listFiles).toHaveBeenLastCalledWith({ page: 2, size: 10, fileName: undefined })
  })
})

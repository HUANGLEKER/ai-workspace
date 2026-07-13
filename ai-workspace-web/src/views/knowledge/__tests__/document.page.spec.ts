import { createApp, nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  listDocuments: vi.fn(),
  rebuildRag: vi.fn(),
  confirm: vi.fn(),
  replace: vi.fn(),
  push: vi.fn()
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
  deleteDocument: vi.fn()
}))
vi.mock('vue-router', async (importOriginal) => {
  const actual = await importOriginal<typeof import('vue-router')>()
  return {
    ...actual,
    useRoute: () => ({ query: { kbId: '42', kbName: '产品知识库' } }),
    useRouter: () => ({ replace: mocks.replace, push: mocks.push })
  }
})
vi.mock('@/components/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/ui')>()
  const { defineComponent } = await import('vue')
  return {
    ...actual,
    confirm: mocks.confirm,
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
})

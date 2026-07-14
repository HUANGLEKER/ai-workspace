import { createApp, nextTick } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  getEvalDatasets: vi.fn(), addEvalDataset: vi.fn(), getEvalCases: vi.fn(), addEvalCase: vi.fn(),
  getEvalExperiments: vi.fn(), runEvalExperiment: vi.fn(), getEvalExperimentReport: vi.fn(), compareEvalExperiments: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() }
}))
vi.hoisted(() => Object.defineProperty(window, 'matchMedia', { configurable: true, value: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }) }))
vi.mock('@/api/eval', () => mocks)
vi.mock('@/components/ui', async (original) => ({ ...await original<typeof import('@/components/ui')>(), toast: mocks.toast }))

import DatasetList from '../DatasetList.vue'
import ExperimentReport from '../ExperimentReport.vue'

const apps: ReturnType<typeof createApp>[] = []
function deferred<T>() { let resolve!: (value: T) => void, reject!: (reason?: unknown) => void; const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no }); return { promise, resolve, reject } }
async function flush() { await Promise.resolve(); await Promise.resolve(); await nextTick() }
async function mount(component: object, path: string, routePath = path) {
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: routePath, component }] })
  await router.push(path); await router.isReady()
  const host = document.createElement('div'); document.body.appendChild(host)
  const app = createApp(component); app.use(router); app.mount(host); apps.push(app); await flush()
  return { host, router }
}
function clickByText(root: ParentNode, text: string) { const button = [...root.querySelectorAll('button')].find(node => node.textContent?.trim() === text) as HTMLButtonElement; expect(button).toBeTruthy(); button.click() }

beforeEach(() => {
  vi.clearAllMocks()
  mocks.getEvalDatasets.mockResolvedValue({ records: [{ id: 1, name: 'A', datasetType: 'rag' }, { id: 2, name: 'B', datasetType: 'rag' }], total: 2 })
  mocks.getEvalCases.mockResolvedValue({ records: [], total: 0 })
})
afterEach(() => { apps.splice(0).forEach(app => app.unmount()); document.body.innerHTML = '' })

describe('evaluation dataset page', () => {
  it('does not reload dataset A after its create finishes when selection switched to B', async () => {
    const add = deferred<object>(); mocks.addEvalCase.mockReturnValue(add.promise)
    const { host } = await mount(DatasetList, '/evaluation/dataset')
    const manage = host.querySelectorAll<HTMLButtonElement>('button[aria-label^="管理用例"]')
    manage[0].click(); await flush()
    clickByText(document.body, '添加用例'); await flush()
    const textarea = document.body.querySelector<HTMLTextAreaElement>('textarea')!; textarea.value = '{"question":"A"}'; textarea.dispatchEvent(new Event('input', { bubbles: true }))
    clickByText(document.body, '保存'); await flush()
    manage[1].click(); await flush()
    add.resolve({}); await flush(); await flush()
    expect(mocks.getEvalCases.mock.calls.map((call: unknown[]) => call[0])).toEqual([1, 2])
    expect(document.body.textContent).toContain('B · 用例')
  })
})

describe('evaluation report page', () => {
  const report = (id: number) => ({ experiment: { id, summary: '{}', status: 'SUCCESS' }, results: [] })
  beforeEach(() => mocks.getEvalExperimentReport.mockImplementation((id: number) => Promise.resolve(report(id))))

  it.each(['resolve', 'reject'] as const)('invalidates an old comparison on route change when it later %s', async outcome => {
    const old = deferred<any>(); mocks.compareEvalExperiments.mockReturnValue(old.promise)
    const { router } = await mount(ExperimentReport, '/evaluation/experiment/7', '/evaluation/experiment/:id')
    const input = document.body.querySelector<HTMLInputElement>('input[placeholder="基线实验 ID"]')!; input.value = '2'; input.dispatchEvent(new Event('input', { bubbles: true }))
    clickByText(document.body, '对比'); await flush()
    await router.push('/evaluation/experiment/8'); await flush()
    if (outcome === 'resolve') old.resolve({ scoreDelta: 9, latencyDeltaMs: 1, betterExperimentId: 7 })
    else old.reject(new Error('old failure'))
    await flush(); await flush()
    expect(document.body.textContent).toContain('评测报告 #8')
    expect(document.body.textContent).not.toContain('9.0000')
    expect(document.body.textContent).not.toContain('old failure')
  })
})

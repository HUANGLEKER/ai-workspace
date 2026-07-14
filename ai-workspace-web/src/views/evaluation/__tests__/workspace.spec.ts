import { describe, expect, it } from 'vitest'
import { createEvaluationWorkspace, datasetPayload, casePayload, experimentPayload } from '../workspace'

describe('evaluation workspace', () => {
  it('keeps request channels independent and accepts only the latest matching context', () => {
    const state = createEvaluationWorkspace()
    const oldCases = state.begin('cases', 1)
    const datasets = state.begin('datasets')
    const latestCases = state.begin('cases', 2)
    expect(state.isCurrent(oldCases)).toBe(false)
    expect(state.isCurrent(datasets)).toBe(true)
    expect(state.isCurrent(latestCases)).toBe(true)
  })

  it('rejects all outstanding work after disposal', () => {
    const state = createEvaluationWorkspace()
    const report = state.begin('report', 7)
    state.dispose()
    expect(state.isCurrent(report)).toBe(false)
  })

  it('isolates out-of-order baseline comparisons by report and baseline ids', () => {
    const state = createEvaluationWorkspace()
    const oldCompare = state.begin('compare', '7:2')
    const latestCompare = state.begin('compare', '7:3')
    expect(state.isCurrent(oldCompare)).toBe(false)
    expect(state.isCurrent(latestCompare)).toBe(true)
  })

  it('prevents duplicate mutations and releases the lock after failure', async () => {
    const state = createEvaluationWorkspace()
    let reject!: (reason?: unknown) => void
    const pending = new Promise<void>((_, fail) => { reject = fail })
    const first = state.runMutation('run', () => pending)
    expect(state.isSubmitting('run')).toBe(true)
    expect(state.runMutation('run', async () => undefined)).toBeNull()
    reject(new Error('failed'))
    await expect(first).rejects.toThrow('failed')
    expect(state.isSubmitting('run')).toBe(false)
    expect(state.runMutation('run', async () => 'retry')).not.toBeNull()
  })

  it('whitelists mutation payloads', () => {
    expect(datasetPayload({ name: 'A', datasetType: 'rag', description: 'D', createBy: 9 } as any)).toEqual({ name: 'A', datasetType: 'rag', description: 'D' })
    expect(casePayload({ datasetId: 1, input: '{}', expectedOutput: '', referenceAnswer: 'R', tags: '[]', id: 8 } as any)).toEqual({ datasetId: 1, input: '{}', referenceAnswer: 'R', tags: '[]' })
    expect(experimentPayload({ datasetId: 1, targetType: 'rag', targetId: 2, config: '{}', status: 'SUCCESS' } as any)).toEqual({ datasetId: 1, targetType: 'rag', targetId: 2, config: '{}' })
  })
})

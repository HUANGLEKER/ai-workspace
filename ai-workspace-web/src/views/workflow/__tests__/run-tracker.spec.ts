import { afterEach, describe, expect, it, vi } from 'vitest'
import { createWorkflowRunTracker } from '../run-tracker'
import { createWorkflowWorkspaceState } from '../workspace'

vi.mock('@/api/workflow', () => ({ getWorkflowRun: vi.fn(), listWorkflowRunSteps: vi.fn() }))

afterEach(() => vi.useRealTimers())
const accepted = { runId: 42, status: 'DISPATCHING' as const, statusUrl: '/api/workflow/run/42', eventsUrl: '/api/workflow/run/42/events' }
describe('workflow stream recovery', () => {
  it('refreshes snapshots before reconnecting with the last applied cursor', async () => {
    vi.useFakeTimers()
    const state = createWorkflowWorkspaceState()
    state.acceptRun(state.beginRun(7), accepted)
    const getRun = vi.fn().mockResolvedValue({ id: 42, workflowId: 7, userId: 1, status: 'RUNNING' })
    const getSteps = vi.fn().mockResolvedValue([])
    const stream = vi.fn().mockImplementationOnce(async (_url, opts) => {
      opts.onEvent({ id: '4', event: 'workflow', data: JSON.stringify({ runId: 42, sequence: 4, type: 'RUN_RUNNING', status: 'RUNNING', data: {}, timestamp: '' }) })
      opts.onError('offline')
    }).mockImplementationOnce(async (_url, opts) => {
      expect(getRun.mock.calls.length).toBeGreaterThanOrEqual(2)
      expect(opts.lastEventId).toBe(4)
      getRun.mockResolvedValue({ id: 42, workflowId: 7, userId: 1, status: 'SUCCEEDED', output: 'done' })
      opts.onEvent({ id: '5', event: 'workflow', data: JSON.stringify({ runId: 42, sequence: 5, type: 'RUN_SUCCEEDED', status: 'SUCCEEDED', data: {}, timestamp: '' }) })
    })
    const tracker = createWorkflowRunTracker(state, { getRun, getSteps, stream })
    const done = tracker.follow(accepted)
    await vi.runAllTimersAsync()
    await done
    expect(stream).toHaveBeenCalledTimes(2)
    expect(state.runOutput.value).toBe('done')
    expect(state.running.value).toBe(false)
  })
  it('aborts the old stream and ignores late snapshots when disposed', async () => {
    const state = createWorkflowWorkspaceState()
    state.acceptRun(state.beginRun(7), accepted)
    let resolveRun!: (value: unknown) => void
    const stream = vi.fn()
    const tracker = createWorkflowRunTracker(state, { getRun: vi.fn(() => new Promise(resolve => { resolveRun = resolve })) as never, getSteps: vi.fn().mockResolvedValue([]), stream })
    const done = tracker.follow(accepted)
    tracker.stop()
    resolveRun({ id: 42, workflowId: 7, userId: 1, status: 'FAILED' })
    await done
    expect(stream).not.toHaveBeenCalled()
    expect(state.runStatus.value).toBe('DISPATCHING')
  })
})

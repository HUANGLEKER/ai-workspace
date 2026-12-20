import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { subscribeWorkflowRunEvents } from '../workflowEventStream'

const mocks = vi.hoisted(() => ({
  streamEventSSE: vi.fn(),
  getWorkflowRun: vi.fn(),
}))

vi.mock('@/api/sse', () => ({ streamEventSSE: mocks.streamEventSSE }))
vi.mock('@/api/workflow', async () => {
  const actual = await vi.importActual<typeof import('@/api/workflow')>('@/api/workflow')
  return { ...actual, getWorkflowRun: mocks.getWorkflowRun }
})

async function flushMicrotasks(rounds = 6) {
  for (let i = 0; i < rounds; i++) {
    await Promise.resolve()
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('subscribeWorkflowRunEvents', () => {
  it('reconnects with Last-Event-ID, deduplicates frames, and spans approval pause', async () => {
    const events: number[] = []
    const onTerminal = vi.fn()
    mocks.getWorkflowRun.mockResolvedValue({ id: 42, status: 'APPROVAL_REQUIRED' })

    mocks.streamEventSSE
      .mockImplementationOnce(async (_url, opts) => {
        expect(opts.lastEventId).toBeUndefined()
        opts.onEvent({
          id: '1',
          event: 'workflow',
          data: JSON.stringify({
            runId: 42,
            sequence: 1,
            type: 'STATUS',
            status: 'APPROVAL_REQUIRED',
            timestamp: '',
            data: {},
          }),
        })
        // Simulate non-terminal drop.
        opts.onDone()
      })
      .mockImplementationOnce(async (_url, opts) => {
        expect(opts.lastEventId).toBe(1)
        // Duplicate frame #1 must be ignored.
        opts.onEvent({
          id: '1',
          event: 'workflow',
          data: JSON.stringify({
            runId: 42,
            sequence: 1,
            type: 'STATUS',
            status: 'APPROVAL_REQUIRED',
            timestamp: '',
            data: {},
          }),
        })
        opts.onEvent({
          id: '2',
          event: 'workflow',
          data: JSON.stringify({
            runId: 42,
            sequence: 2,
            type: 'STATUS',
            status: 'SUCCEEDED',
            timestamp: '',
            data: {},
          }),
        })
        opts.onDone()
      })

    const ctrl = new AbortController()
    subscribeWorkflowRunEvents({
      runId: 42,
      signal: ctrl.signal,
      onEvent: (evt) => events.push(evt.sequence),
      onTerminal,
      baseDelayMs: 50,
    })

    await flushMicrotasks()
    await vi.advanceTimersByTimeAsync(60)
    await flushMicrotasks()

    expect(events).toEqual([1, 2])
    expect(onTerminal).toHaveBeenCalledTimes(1)
    expect(mocks.streamEventSSE).toHaveBeenCalledTimes(2)
  })

  it('replays a malformed frame without moving past it', async () => {
    const onEvent = vi.fn()
    mocks.getWorkflowRun.mockResolvedValue({ status: 'RUNNING' })
    mocks.streamEventSSE
      .mockImplementationOnce(async (_, opts) => {
        opts.onEvent({ id: '1', data: '{' })
        opts.onEvent({ id: '2', data: '{"runId":9,"sequence":2,"type":"RUN_STARTED"}' })
        opts.onDone()
      })
      .mockImplementationOnce(async (_, opts) => {
        opts.onEvent({ id: '1', data: '{"runId":9,"sequence":1,"type":"RUN_CREATED"}' })
      })
    subscribeWorkflowRunEvents({ runId: 9, signal: new AbortController().signal, onEvent })
    await vi.advanceTimersByTimeAsync(600)
    expect(mocks.streamEventSSE.mock.calls[1][1].lastEventId).toBeUndefined()
    expect(onEvent).toHaveBeenCalledWith(expect.objectContaining({ sequence: 1 }))
  })

  it('converges via snapshot when terminal event is lost', async () => {
    const onTerminal = vi.fn()
    mocks.getWorkflowRun.mockResolvedValue({ id: 9, status: 'SUCCEEDED' })
    mocks.streamEventSSE.mockImplementationOnce(async (_url, opts) => {
      opts.onEvent({ id: '1', event: 'error', data: '{"error":"db err"}' })
      opts.onDone()
    })

    const ctrl = new AbortController()
    subscribeWorkflowRunEvents({
      runId: 9,
      signal: ctrl.signal,
      onEvent: vi.fn(),
      onTerminal,
      baseDelayMs: 50,
    })

    await flushMicrotasks()
    expect(mocks.getWorkflowRun).toHaveBeenCalledWith(9)
    expect(onTerminal).toHaveBeenCalledTimes(1)
    expect(mocks.streamEventSSE).toHaveBeenCalledTimes(1)
  })

  it('stops reconnecting immediately when aborted', async () => {
    mocks.getWorkflowRun.mockResolvedValue({ id: 7, status: 'RUNNING' })
    mocks.streamEventSSE.mockImplementationOnce(async (_url, opts) => {
      opts.onError('network drop')
    })

    const ctrl = new AbortController()
    subscribeWorkflowRunEvents({
      runId: 7,
      signal: ctrl.signal,
      onEvent: vi.fn(),
      baseDelayMs: 100,
    })

    await flushMicrotasks()
    ctrl.abort()
    await vi.advanceTimersByTimeAsync(5000)
    expect(mocks.streamEventSSE).toHaveBeenCalledTimes(1)
  })
})

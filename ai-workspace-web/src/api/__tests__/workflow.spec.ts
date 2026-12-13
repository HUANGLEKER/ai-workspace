import { afterEach, describe, expect, it, vi } from 'vitest'
import request from '../request'
import { runWorkflow } from '../workflow'

vi.mock('../request', () => ({ default: { post: vi.fn() } }))
afterEach(() => vi.clearAllMocks())

describe('reliable workflow API', () => {
  it('sends the explicit idempotency key and returns the accepted run', async () => {
    const accepted = {
      runId: 42,
      status: 'DISPATCHING',
      statusUrl: '/api/workflow/run/42',
      eventsUrl: '/api/workflow/run/42/events',
    }
    vi.mocked(request.post).mockResolvedValue(accepted)
    await expect(runWorkflow(7, 'hello', true, 'attempt-1')).resolves.toEqual(accepted)
    expect(request.post).toHaveBeenCalledWith(
      '/workflow/7/run',
      { input: 'hello', useMemory: true },
      { headers: { 'Idempotency-Key': 'attempt-1' } },
    )
  })
})

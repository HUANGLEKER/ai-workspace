import { afterEach, describe, expect, it, vi } from 'vitest'
import { streamEventSSE } from '../sse'

afterEach(() => vi.unstubAllGlobals())
function response(text: string) {
  const bytes = new TextEncoder().encode(text)
  return new Response(
    new ReadableStream({
      start(controller) {
        for (const byte of bytes) controller.enqueue(new Uint8Array([byte]))
        controller.close()
      },
    }),
    { headers: { 'content-type': 'text/event-stream' } },
  )
}
describe('GET event SSE', () => {
  it('accepts CR-only event boundaries including the final byte', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response('id: 1\rdata: first\r\r')))
    const onEvent = vi.fn()
    await streamEventSSE('/api/events', { onEvent, onDone: vi.fn(), onError: vi.fn() })
    expect(onEvent).toHaveBeenCalledWith({ id: '1', event: 'message', data: 'first' })
  })
  it('decodes split UTF-8, CRLF, multiline data and cursors without posting a body', async () => {
    localStorage.setItem('token', 'test-token')
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        response(': ping\r\n\r\nid: 18\r\nevent: workflow\r\ndata: 中文\r\ndata: second\r\n\r\n'),
      )
    vi.stubGlobal('fetch', fetchMock)
    const onEvent = vi.fn()
    const onDone = vi.fn()
    const onError = vi.fn()
    await streamEventSSE('/api/workflow/run/42/events', {
      lastEventId: 17,
      onEvent,
      onDone,
      onError,
    })
    expect(onEvent).toHaveBeenCalledExactlyOnceWith({
      id: '18',
      event: 'workflow',
      data: '中文\nsecond',
    })
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/workflow/run/42/events',
      expect.objectContaining({
        method: 'GET',
        headers: expect.objectContaining({
          Authorization: 'Bearer test-token',
          'Last-Event-ID': '17',
        }),
      }),
    )
    expect(fetchMock.mock.calls[0][1]).not.toHaveProperty('body')
    expect(onDone).toHaveBeenCalledOnce()
    expect(onError).not.toHaveBeenCalled()
  })
  it('reports JSON errors instead of treating them as an empty stream', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(Response.json({ code: 429, message: 'limited' })),
    )
    const onDone = vi.fn()
    const onError = vi.fn()
    await streamEventSSE('/api/events', { onEvent: vi.fn(), onDone, onError })
    expect(onError).toHaveBeenCalledWith('limited')
    expect(onDone).not.toHaveBeenCalled()
  })
  it('treats user abort as completion without an error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new DOMException('Aborted', 'AbortError')))
    const onDone = vi.fn()
    const onError = vi.fn()
    await streamEventSSE('/api/events', {
      signal: new AbortController().signal,
      onEvent: vi.fn(),
      onDone,
      onError,
    })
    expect(onDone).toHaveBeenCalledOnce()
    expect(onError).not.toHaveBeenCalled()
  })
  it('discards incomplete events on disconnect so replay can recover them', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response('id: 19\ndata: incomplete')))
    const onEvent = vi.fn()
    await streamEventSSE('/api/events', { onEvent, onDone: vi.fn(), onError: vi.fn() })
    expect(onEvent).not.toHaveBeenCalled()
  })
})

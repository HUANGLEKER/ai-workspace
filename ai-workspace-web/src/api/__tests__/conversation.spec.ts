import { beforeEach, expect, it, vi } from 'vitest'
import { deleteChatMessage, sendMessageStream } from '../chat'
import { deleteRagMessage, ragChatStream } from '../kb'

const mocks = vi.hoisted(() => ({ stream: vi.fn(), remove: vi.fn() }))
vi.mock('../sse', () => ({ streamSSE: mocks.stream }))
vi.mock('../request', () => ({ default: { delete: mocks.remove } }))
beforeEach(() => vi.clearAllMocks())
it('sends persistent regeneration IDs and dispatches persisted message IDs', () => {
  const ids = vi.fn()
  const done = vi.fn()
  sendMessageStream(1, '', vi.fn(), done, vi.fn(), undefined, undefined, undefined, {
    regenerateMessageId: 9,
    onMessageIds: ids,
  })
  const [url, body, opts] = mocks.stream.mock.calls[0]
  expect(url).toBe('/api/chat/send')
  expect(body.regenerateMessageId).toBe(9)
  expect(opts.requireDone).toBe(true)
  opts.onMeta('{"type":"message_ids","userId":10,"assistantId":11}')
  expect(ids).toHaveBeenCalledWith({ type: 'message_ids', userId: 10, assistantId: 11 })
  ragChatStream(
    { sessionId: 2, question: '', regenerateMessageId: 8 },
    vi.fn(),
    vi.fn(),
    done,
    vi.fn(),
  )
  expect(mocks.stream.mock.calls[1][1].regenerateMessageId).toBe(8)
  expect(mocks.stream.mock.calls[1][2].requireDone).toBe(true)
})
it('deletes individual messages through owned session paths', async () => {
  await deleteChatMessage(1, 2)
  await deleteRagMessage(3, 4)
  expect(mocks.remove.mock.calls).toEqual([
    ['/chat/session/1/messages/2'],
    ['/rag/session/3/messages/4'],
  ])
})

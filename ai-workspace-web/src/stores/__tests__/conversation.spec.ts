import { beforeEach, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useChatStore } from '../chat'
import { useRagStore } from '../rag'
import { useAuthStore } from '../auth'
const api = vi.hoisted(() => ({ listMessages: vi.fn(), listRagMessages: vi.fn(), listRagSessions: vi.fn(), listModels: vi.fn(), listSessions: vi.fn() }))
vi.mock('@/api/chat', () => ({ ...api }))
vi.mock('@/api/kb', () => ({ ...api }))
vi.mock('@/api/auth', () => ({ getUserInfo: vi.fn() }))
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(r => { resolve = r }); return { promise, resolve } }
beforeEach(() => { setActivePinia(createPinia()); vi.clearAllMocks() })
it.each(['chat', 'rag'])('ignores obsolete %s history and clears private state at logout', async name => {
  const store = name === 'chat' ? useChatStore() : useRagStore()
  const method = name === 'chat' ? api.listMessages : api.listRagMessages
  const a = deferred<unknown[]>(), b = deferred<unknown[]>()
  method.mockReturnValueOnce(a.promise).mockReturnValueOnce(b.promise)
  if ('selectedKbId' in store) store.selectedKbId = 1
  const first = store.selectSession({ id: 1, kbId: 1, modelName: 'a' } as never)
  const second = store.selectSession({ id: 2, kbId: 1, modelName: 'b' } as never)
  b.resolve([{ content: 'B' }]); await second
  a.resolve([{ content: 'A' }]); await first
  expect(store.messages[0].content).toBe('B')
  useAuthStore().logout()
  expect(store.currentSession).toBeNull()
  expect(store.messages).toEqual([])
})
it('does not repopulate history after logout', async () => {
  const pending = deferred<unknown[]>(); api.listMessages.mockReturnValue(pending.promise)
  const store = useChatStore(); const task = store.selectSession({ id: 1 } as never)
  useAuthStore().logout(); pending.resolve([{ content: 'private' }]); await task
  expect(store.messages).toEqual([])
})
it('ignores obsolete knowledge base session lists', async () => {
  const a = deferred<unknown[]>(), b = deferred<unknown[]>()
  api.listRagSessions.mockReturnValueOnce(a.promise).mockReturnValueOnce(b.promise)
  const store = useRagStore(); const first = store.selectKb(1), second = store.selectKb(2)
  b.resolve([{ id: 2, kbId: 2 }]); await second; a.resolve([{ id: 1, kbId: 1 }]); await first
  expect(store.sessions.map(s => s.id)).toEqual([2])
})

it('clears the old KB immediately and refuses a stale sidebar click while the new list is pending', async () => {
  const store = useRagStore()
  const old = { id: 10, kbId: 1 }
  const incoming = deferred<unknown[]>()
  api.listRagSessions.mockResolvedValueOnce([old]).mockReturnValueOnce(incoming.promise)
  await store.selectKb(1)
  const stale = store.sessions[0]
  const switching = store.selectKb(2)
  expect(store.sessions).toEqual([])
  await store.selectSession(stale)
  expect(api.listRagMessages).not.toHaveBeenCalled()
  incoming.resolve([old, { id: 20, kbId: 2 }])
  await switching
  expect(store.sessions.map(s => s.id)).toEqual([20])
  expect(store.currentSession).toBeNull()
})

it('does not apply old KB history after a switch', async () => {
  const store = useRagStore()
  api.listRagSessions.mockResolvedValueOnce([{ id: 1, kbId: 1 }]).mockResolvedValueOnce([])
  await store.selectKb(1)
  const incoming = deferred<unknown[]>()
  api.listRagMessages.mockReturnValueOnce(incoming.promise)
  const old = store.selectSession(store.sessions[0])
  await store.selectKb(2)
  incoming.resolve([{ content: 'old answer' }])
  await old
  expect(store.messages).toEqual([])
  expect(store.messagesLoading).toBe(false)
})

it.each(['chat', 'rag'])('keeps %s history when regeneration and history refresh both fail before any token', async name => {
  const store = name === 'chat' ? useChatStore() : useRagStore()
  if ('selectedKbId' in store) store.selectedKbId = 1
  const session = { id: 1, kbId: 1 } as never
  const request = name === 'chat' ? api.listMessages : api.listRagMessages
  store.messages = [
    { role: 'user', content: 'Q', id: 1 },
    { role: 'assistant', content: 'A', id: 2, replyToMessageId: 1 },
    { role: 'user', content: 'Q2', id: 3 }
  ]
  request.mockRejectedValueOnce(new Error('offline'))
  const recovery = store.selectSession(session, { targetId: 2 })
  expect(store.messages.map(m => m.id)).toEqual([1, 2, 3])
  await recovery
  expect(store.messages.map(m => m.id)).toEqual([1, 2, 3])
  expect(store.messagesLoading).toBe(false)
})

it.each(['chat', 'rag'])('reconciles an interrupted %s regeneration without dropping partial output', async name => {
  const store = name === 'chat' ? useChatStore() : useRagStore()
  if ('selectedKbId' in store) store.selectedKbId = 1
  const session = { id: 1, kbId: 1 } as never
  const request = name === 'chat' ? api.listMessages : api.listRagMessages
  const recovery = { targetId: 2, partial: { role: 'assistant' as const, content: 'part' } }
  const savedUser = { role: 'user', content: 'Q', id: 3 }
  const savedReply = { role: 'assistant', content: 'partial', id: 4, replyToMessageId: 3 }
  store.messages = [{ role: 'assistant', content: 'old', id: 2 }]
  request.mockResolvedValueOnce([...store.messages]).mockResolvedValueOnce([savedUser]).mockResolvedValueOnce([savedUser, savedReply])
  await store.selectSession(session, recovery)
  expect(store.messages.map(m => m.content)).toEqual(['old'])
  await store.selectSession(session, recovery)
  expect(store.messages.map(m => m.content)).toEqual(['Q', 'part'])
  await store.selectSession(session, recovery)
  expect(store.messages.map(m => m.content)).toEqual(['Q', 'partial'])
})

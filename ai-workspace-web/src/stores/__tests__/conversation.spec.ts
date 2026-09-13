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
  const first = store.selectSession({ id: 1, modelName: 'a' } as never)
  const second = store.selectSession({ id: 2, modelName: 'b' } as never)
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
  b.resolve([{ id: 2 }]); await second; a.resolve([{ id: 1 }]); await first
  expect(store.sessions.map(s => s.id)).toEqual([2])
})

import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createPinia, disposePinia, setActivePinia } from 'pinia'
import { useAuthStore } from '@/stores/auth'
import { useChatStore } from '@/stores/chat'
import { userEpoch } from '@/stores/userScope'
import { streamSSE, streamEventSSE } from '../sse'
import request from '../request'
import { refreshSession } from '../authSession'

vi.mock('@/router', () => ({ default: { push: vi.fn(), currentRoute: { value: { path: '/chat' } } } }))
vi.mock('@/components/ui/toast', () => ({ toast: { error: vi.fn() } }))
let pinia: ReturnType<typeof createPinia>
beforeEach(() => {
  pinia = createPinia()
  setActivePinia(pinia)
  useAuthStore().setToken('tab-a')
  useChatStore().messages.push({ role: 'user', content: 'private' })
})
afterEach(() => {
  disposePinia(pinia)
  localStorage.clear()
  vi.unstubAllGlobals()
})

it.each(['tab-b', null])('invalidates cached state and pending streams on a storage change (%s)', async next => {
  const epoch = userEpoch()
  const onChunk = vi.fn(), onDone = vi.fn(), onError = vi.fn()
  let signal!: AbortSignal
  let finish!: (value: Response) => void
  vi.stubGlobal('fetch', vi.fn((_: string, options: RequestInit) => {
    signal = options.signal!
    return new Promise<Response>(resolve => { finish = resolve })
  }))
  const task = streamSSE('/api/chat/send', {}, { onChunk, onDone, onError })
  if (next) localStorage.setItem('token', next)
  else localStorage.clear()
  window.dispatchEvent(new StorageEvent('storage', { key: next ? 'token' : null, newValue: next }))
  finish(new Response('data: {"token":"late"}\n\ndata: [DONE]\n\n'))
  await task
  expect(userEpoch()).toBeGreaterThan(epoch)
  expect(signal.aborted).toBe(true)
  expect(useChatStore().messages).toEqual([])
  expect(useAuthStore().token).toBe('')
  expect(localStorage.getItem('token')).toBe(next)
  expect(onChunk).not.toHaveBeenCalled()
  expect(onDone).not.toHaveBeenCalled()
  expect(onError).not.toHaveBeenCalled()
})

it.each(['REST', 'SSE', 'events', 'refresh'])('blocks %s even before the storage event reaches the old tab', async kind => {
  const send = vi.fn().mockResolvedValue(Response.json({ code: 200 }))
  vi.stubGlobal('fetch', send)
  const opts = { onChunk: vi.fn(), onEvent: vi.fn(), onError: vi.fn(), onDone: vi.fn() }
  localStorage.setItem('token', 'tab-b')
  if (kind === 'REST') await expect(request.post('/chat/session/add', {}, { adapter: send })).rejects.toThrow()
  if (kind === 'SSE') await streamSSE('/api/chat/send', {}, opts)
  if (kind === 'events') await streamEventSSE('/api/workflow/run/1/events', opts)
  if (kind === 'refresh') expect(await refreshSession()).toBe(false)
  expect(send).not.toHaveBeenCalled()
  expect(useChatStore().messages).toEqual([])
  useAuthStore().logout()
  expect(localStorage.getItem('token')).toBe('tab-b')
})

it('does not refresh or log out a new account after an old 401', async () => {
  const fetchMock = vi.fn().mockResolvedValue(Response.json({ code: 401 }))
  vi.stubGlobal('fetch', fetchMock)
  const adapter = vi.fn(async config => {
    localStorage.setItem('token', 'tab-b')
    return { data: { code: 401 }, status: 200, statusText: 'OK', headers: {}, config }
  })
  await expect(request.get('/chat/session/list', { adapter })).rejects.toThrow()
  expect(fetchMock).not.toHaveBeenCalled()
  expect(localStorage.getItem('token')).toBe('tab-b')
})

it('keeps the same user scope on a successful local refresh', async () => {
  const epoch = userEpoch()
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ code: 200, data: { token: 'tab-a-next' } })))
  expect(await refreshSession()).toBe(true)
  expect(userEpoch()).toBe(epoch)
  expect(useAuthStore().token).toBe('tab-a-next')
  expect(useChatStore().messages).toHaveLength(1)
})

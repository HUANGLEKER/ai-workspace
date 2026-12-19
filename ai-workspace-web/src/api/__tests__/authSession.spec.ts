import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { bindAuthSession, useAuthStore } from '@/stores/auth'
import { refreshSession } from '../authSession'

vi.mock('@/api/auth', () => ({ getUserInfo: vi.fn() }))

beforeEach(() => {
  localStorage.clear()
  useAuthStore.getState()._resetForTest()
  bindAuthSession()
})

afterEach(() => vi.unstubAllGlobals())

it('does not restore credentials after logout during refresh', async () => {
  useAuthStore.getState().setToken('old')
  let resolve!: (value: Response) => void
  vi.stubGlobal(
    'fetch',
    vi.fn(
      () =>
        new Promise<Response>((r) => {
          resolve = r
        }),
    ),
  )
  const pending = refreshSession()
  useAuthStore.getState().logout()
  resolve(new Response(JSON.stringify({ code: 200, data: { token: 'new' } })))
  expect(await pending).toBe(false)
  expect(useAuthStore.getState().token).toBe('')
  expect(localStorage.getItem('token')).toBeNull()
})

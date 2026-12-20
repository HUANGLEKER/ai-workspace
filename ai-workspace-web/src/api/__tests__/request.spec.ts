import { expect, it, vi } from 'vitest'
import { resetUserScope } from '@/stores/userScope'

const mocks = vi.hoisted(() => ({ refresh: vi.fn(), expire: vi.fn() }))
vi.mock('../authSession', () => ({ refreshSession: mocks.refresh, expireSession: mocks.expire }))

import request from '../request'

it('an old 401 cannot log out a new user while refresh is pending', async () => {
  let resolve!: (value: boolean) => void
  mocks.refresh.mockImplementation(
    () =>
      new Promise<boolean>((r) => {
        resolve = r
      }),
  )
  request.defaults.adapter = async (config) => ({
    data: { code: 401 },
    status: 200,
    statusText: 'OK',
    headers: {},
    config,
  })
  const pending = request.get('/test').catch((error) => error)
  await vi.waitFor(() => expect(mocks.refresh).toHaveBeenCalled())
  resetUserScope()
  resolve(false)
  await pending
  expect(mocks.expire).not.toHaveBeenCalled()
})

it('concurrent 401s trigger expireSession once after refresh fails', async () => {
  mocks.expire.mockClear()
  const { expireSession, setSessionExpiredHandler } =
    await vi.importActual<typeof import('../authSession')>('../authSession')
  const handler = vi.fn()
  const { useAuthStore } = await import('@/stores/auth')
  const logoutSpy = vi.spyOn(useAuthStore.getState(), 'logout').mockImplementation(() => {})
  setSessionExpiredHandler(handler)
  await Promise.all([expireSession(), expireSession()])
  expect(handler).toHaveBeenCalledTimes(1)
  setSessionExpiredHandler(null)
  logoutSpy.mockRestore()
})

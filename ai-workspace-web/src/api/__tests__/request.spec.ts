import { expect, it, vi } from 'vitest'
import { resetUserScope } from '@/stores/userScope'

const mocks = vi.hoisted(() => ({ refresh: vi.fn(), logout: vi.fn(), navigate: vi.fn() }))
vi.mock('../authSession', () => ({ refreshSession: mocks.refresh }))
vi.mock('@/stores/auth', () => ({
  useAuthStore: { getState: () => ({ logout: mocks.logout }) },
}))
vi.mock('@/router', () => ({
  default: {
    state: { location: { pathname: '/chat', href: '/chat' } },
    navigate: mocks.navigate,
  },
}))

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
  expect(mocks.logout).not.toHaveBeenCalled()
  expect(mocks.navigate).not.toHaveBeenCalled()
})

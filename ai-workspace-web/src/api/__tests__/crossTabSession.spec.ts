import { queryClient } from '@/lib/queryClient'
import { bindAuthSession, useAuthStore } from '@/stores/auth'
import { sessionToken, userEpoch } from '@/stores/userScope'
import { beforeEach, expect, it, vi } from 'vitest'

vi.mock('@/api/auth', () => ({ getUserInfo: vi.fn() }))

beforeEach(() => {
  localStorage.clear()
  queryClient.clear()
  useAuthStore.getState()._resetForTest()
  bindAuthSession()
})

it('invalidates current tab and clears TanStack Query cache without deleting another tab token', () => {
  useAuthStore.getState().setToken('token-user-a')
  queryClient.setQueryData(['dashboard', 'workspace'], { kpis: [] })
  const initialEpoch = userEpoch()

  // Simulate another tab switching to user B
  localStorage.setItem('token', 'token-user-b')
  window.dispatchEvent(new StorageEvent('storage', { key: 'token', newValue: 'token-user-b' }))

  expect(sessionToken()).toBeNull()
  expect(useAuthStore.getState().sessionChanged).toBe(true)
  expect(useAuthStore.getState().token).toBe('')
  expect(userEpoch()).toBeGreaterThan(initialEpoch)
  // Must NOT delete user B's shared token in localStorage
  expect(localStorage.getItem('token')).toBe('token-user-b')
  // Must clear TanStack Query cached data from user A
  expect(queryClient.getQueryData(['dashboard', 'workspace'])).toBeUndefined()
})

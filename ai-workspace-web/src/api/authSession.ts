import {
  onUserReset,
  sessionCurrent,
  sessionToken,
  userEpoch,
  userSignal,
} from '@/stores/userScope'

let refreshing: Promise<boolean> | null = null
let expiredEpoch: number | null = null
let sessionExpiredHandler: (() => void) | null = null

export function setSessionExpiredHandler(handler: (() => void) | null) {
  sessionExpiredHandler = handler
}

onUserReset(() => {
  refreshing = null
})
// Refresh only before a request has been accepted; never replay a partial stream.
export function refreshSession(): Promise<boolean> {
  const epoch = userEpoch()
  const token = sessionToken()
  if (!token) return Promise.resolve(false)
  if (refreshing) return refreshing
  const task = (async () => {
    try {
      const response = await fetch('/api/auth/refresh', {
        method: 'POST',
        signal: userSignal(),
        headers: { Authorization: `Bearer ${token}` },
      })
      const result = await response.json()
      if (epoch !== userEpoch() || sessionToken() !== token) return false
      if (result.code !== 200 || typeof result.data?.token !== 'string') return false
      const { useAuthStore } = await import('@/stores/auth')
      if (epoch !== userEpoch() || sessionToken() !== token) return false
      useAuthStore.getState().setToken(result.data.token)
      return true
    } catch {
      return false
    }
  })()
  refreshing = task
  void task.finally(() => {
    if (refreshing === task) refreshing = null
  })
  return task
}

export async function expireSession() {
  const epoch = userEpoch()
  if (!sessionCurrent(epoch) || expiredEpoch === epoch) return
  expiredEpoch = epoch
  const { useAuthStore } = await import('@/stores/auth')
  if (!sessionCurrent(epoch)) return
  useAuthStore.getState().logout()
  sessionExpiredHandler?.()
}

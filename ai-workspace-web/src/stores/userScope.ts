// Authentication changes invalidate both cached data and outstanding callbacks.
let epoch = 0
let controller = new AbortController()
let validateSession: ((storedToken: string) => boolean) | undefined
const listeners = new Set<() => void>()
export const userEpoch = () => epoch
export const userSignal = () => controller.signal

// The active Zustand auth store owns the tab's identity. Reading storage alone could
// silently attach another tab's credentials to an action on the old page.
export function bindSession(check: (storedToken: string) => boolean) {
  validateSession = check
  const onStorage = (event: StorageEvent) => {
    if (event.key === 'token' || event.key === null) sessionToken()
  }
  window.addEventListener('storage', onStorage)
  window.addEventListener('pageshow', sessionToken)
  return () => {
    if (validateSession === check) validateSession = undefined
    window.removeEventListener('storage', onStorage)
    window.removeEventListener('pageshow', sessionToken)
  }
}

/** Empty means signed out, null means this tab has lost its session. */
export function sessionToken(): string | null {
  const stored = localStorage.getItem('token') ?? ''
  return validateSession && !validateSession(stored) ? null : stored
}

export function sessionCurrent(capturedEpoch: number) {
  return capturedEpoch === epoch && sessionToken() !== null
}
export function onUserReset(reset: () => void) {
  listeners.add(reset)
  return () => {
    listeners.delete(reset)
  }
}
export function resetUserScope() {
  epoch++
  const previous = controller
  controller = new AbortController()
  for (const reset of listeners) reset()
  previous.abort()
}

// Authentication changes invalidate both cached data and outstanding callbacks.
let epoch = 0
const listeners = new Set<() => void>()
export const userEpoch = () => epoch
export function onUserReset(reset: () => void) {
  listeners.add(reset)
  return () => { listeners.delete(reset) }
}
export function resetUserScope() {
  epoch++
  for (const reset of listeners) reset()
}

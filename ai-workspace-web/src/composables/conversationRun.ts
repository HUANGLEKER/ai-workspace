import { onUserReset, userEpoch } from '@/stores/userScope'

export function createConversationRun(currentSession: () => number | undefined) {
  let generation = 0
  let controller: AbortController | undefined
  function invalidate() { generation++; controller?.abort(); controller = undefined }
  const unsubscribe = onUserReset(invalidate)
  return {
    start(sessionId: number) {
      invalidate()
      controller = new AbortController()
      const id = generation, epoch = userEpoch()
      return { signal: controller.signal, active: () => id === generation && epoch === userEpoch() && currentSession() === sessionId }
    },
    invalidate,
    stop: () => controller?.abort(),
    dispose() { invalidate(); unsubscribe() }
  }
}

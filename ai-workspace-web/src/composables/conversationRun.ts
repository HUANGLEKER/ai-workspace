import { onUserReset, userEpoch } from '@/stores/userScope'
import type { ChatMessage, TokenUsage } from '@/types'

/** A missing provider round makes the total for this reply unknown. */
export function mergeUsage(prev: TokenUsage | null, next: TokenUsage): TokenUsage {
  if (!prev) return next
  const add = (a: number | null, b: number | null) => (a === null || b === null ? null : a + b)
  return {
    promptTokens: add(prev.promptTokens, next.promptTokens),
    completionTokens: add(prev.completionTokens, next.completionTokens),
    totalTokens: add(prev.totalTokens, next.totalTokens),
  }
}

export function regenerationTarget(messages: ChatMessage[], index: number) {
  const reply = messages[index]
  if (reply?.role !== 'assistant' || !reply.id || !reply.replyToMessageId) return
  const user = messages.find(
    (m, i) => i < index && m.role === 'user' && m.id === reply.replyToMessageId,
  )
  if (user) return { user, assistantId: reply.id }
}

/** Only a durable message_ids frame confirms that the server replaced this branch. */
export function bindTurnIds(
  messages: ChatMessage[],
  user: ChatMessage,
  ids: { userId: number; assistantId: number },
) {
  const index = messages.indexOf(user)
  if (index < 0 || !ids.userId || !ids.assistantId) return
  messages.splice(index + 1)
  user.id = ids.userId
  return { id: ids.assistantId, replyToMessageId: ids.userId }
}

export interface RewindRecovery {
  targetId: number
  partial?: ChatMessage
}

// A stopped stream may race the final database write. Preserve unsaved text
// without duplicating a reply that has already appeared in the history.
export function recoveredHistory(history: ChatMessage[], recovery?: RewindRecovery) {
  const partial = recovery?.partial
  if (
    !recovery ||
    !partial ||
    history.some((m) => m.id === recovery.targetId) ||
    history.some(
      (m) =>
        m.role === 'assistant' &&
        (m.replyToMessageId ?? 0) > recovery.targetId &&
        m.content.startsWith(partial.content),
    )
  )
    return history
  return [...history, partial]
}

export function createConversationRun(currentSession: () => number | undefined) {
  let generation = 0
  let controller: AbortController | undefined
  function invalidate() {
    generation++
    controller?.abort()
    controller = undefined
  }
  const unsubscribe = onUserReset(invalidate)
  return {
    start(sessionId: number) {
      invalidate()
      controller = new AbortController()
      const id = generation
      const epoch = userEpoch()
      return {
        signal: controller.signal,
        active: () => id === generation && epoch === userEpoch() && currentSession() === sessionId,
      }
    },
    invalidate,
    stop: () => controller?.abort(),
    dispose() {
      invalidate()
      unsubscribe()
    },
  }
}

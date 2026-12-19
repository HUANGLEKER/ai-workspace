import { expect, it } from 'vitest'
import type { ChatMessage } from '@/types'
import {
  bindTurnIds,
  createConversationRun,
  mergeUsage,
  regenerationTarget,
} from '../conversationRun'

it('sums provider rounds, preserves a real zero and never hides an unknown round', () => {
  const zero = { promptTokens: 0, completionTokens: 0, totalTokens: 0 }
  const known = { promptTokens: 4, completionTokens: 2, totalTokens: 6 }
  const unknown = { promptTokens: null, completionTokens: null, totalTokens: null }
  expect(mergeUsage(null, zero)).toEqual(zero)
  const first = mergeUsage(null, known)
  expect(mergeUsage(first, known)).toEqual({
    promptTokens: 8,
    completionTokens: 4,
    totalTokens: 12,
  })
  expect(mergeUsage(first, { ...unknown, promptTokens: 5 })).toEqual({
    ...unknown,
    promptTokens: 9,
  })
  const missing = mergeUsage(first, unknown)
  expect(missing).toEqual(unknown)
  expect(mergeUsage(missing, known)).toEqual(unknown)
})

it('invalidates old callbacks before abort and preserves a user stop completion', () => {
  let selected = 1
  const run = createConversationRun(() => selected)
  const first = run.start(1)
  let staleCompletion = false
  first.signal.addEventListener('abort', () => {
    staleCompletion = first.active()
  })
  selected = 2
  run.invalidate()
  expect(staleCompletion).toBe(false)
  expect(first.active()).toBe(false)
  const second = run.start(2)
  run.stop()
  expect(second.active()).toBe(true)
  run.dispose()
  expect(second.active()).toBe(false)
})

it('refuses orphaned and unlinked replies instead of rewinding another turn', () => {
  const history: ChatMessage[] = [
    { id: 1, role: 'user', content: 'Q1' },
    { id: 2, role: 'assistant', content: 'A1', replyToMessageId: 1 },
    { id: 4, role: 'assistant', content: 'A2', replyToMessageId: 3 },
    { id: 5, role: 'assistant', content: 'legacy' },
  ]
  expect(regenerationTarget(history, 2)).toBeUndefined()
  expect(regenerationTarget(history, 3)).toBeUndefined()
  expect(history.map((m) => m.id)).toEqual([1, 2, 4, 5])
})

it('uses the linked user for interleaved replies and rewinds only after durable IDs', () => {
  const history: ChatMessage[] = [
    { id: 1, role: 'user', content: 'Q1' },
    { id: 2, role: 'user', content: 'Q2' },
    { id: 3, role: 'assistant', content: 'A2', replyToMessageId: 2 },
    { id: 4, role: 'assistant', content: 'A1', replyToMessageId: 1 },
  ]
  const target = regenerationTarget(history, 3)!
  expect(target.user.content).toBe('Q1')
  expect(target.assistantId).toBe(4)
  expect(history).toHaveLength(4)
  const binding = bindTurnIds(history, target.user, { userId: 5, assistantId: 6 })
  expect(binding).toEqual({ id: 6, replyToMessageId: 5 })
  expect(history).toEqual([{ id: 5, role: 'user', content: 'Q1' }])
})

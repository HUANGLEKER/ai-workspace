import { expect, it } from 'vitest'
import { createConversationRun } from '../conversationRun'
it('invalidates old callbacks before abort and preserves a user stop completion', () => {
  let selected = 1
  const run = createConversationRun(() => selected)
  const first = run.start(1)
  let staleCompletion = false
  first.signal.addEventListener('abort', () => { staleCompletion = first.active() })
  selected = 2; run.invalidate()
  expect(staleCompletion).toBe(false)
  expect(first.active()).toBe(false)
  const second = run.start(2); run.stop()
  expect(second.active()).toBe(true)
  run.dispose(); expect(second.active()).toBe(false)
})

import { describe, expect, it, vi } from 'vitest'
import { createInspectorState, groupConversations, openWelcomePrompt, resetConversationContext, selectInspectorSources, shouldResetDeletedSession } from '../workspace'

describe('groupConversations', () => {
  it('groups recent conversations into stable time sections', () => {
    const now = new Date('2026-07-11T12:00:00')
    const groups = groupConversations([
      { id: 1, title: '今天的对话', updateTime: '2026-07-11T09:00:00' },
      { id: 2, title: '昨天的对话', updateTime: '2026-07-10T09:00:00' },
      { id: 3, title: '本周的对话', updateTime: '2026-07-06T09:00:00' },
      { id: 4, title: '本月的对话', updateTime: '2026-06-20T09:00:00' }
    ], now)

    expect(groups.map((group) => [group.key, group.sessions.map((session) => session.id)])).toEqual([
      ['today', [1]],
      ['yesterday', [2]],
      ['last7Days', [3]],
      ['last30Days', [4]]
    ])
  })
})

describe('conversation context coordination', () => {
  it('resets every per-session context source', () => {
    const calls: string[] = []
    resetConversationContext({ clearMemory: () => calls.push('memory'), clearSources: () => calls.push('sources'), resetArtifact: () => calls.push('artifact'), resetInspector: () => calls.push('inspector') })
    expect(calls).toEqual(['memory', 'sources', 'artifact', 'inspector'])
  })

  it('only resets after deleting the current session', () => {
    expect(shouldResetDeletedSession(7, 7)).toBe(true)
    expect(shouldResetDeletedSession(7, 8)).toBe(false)
    expect(shouldResetDeletedSession(null, 7)).toBe(false)
  })

  it('prefers live sources and falls back to latest persisted sources', () => {
    const old = [{ document_id: 'old' }] as any
    const latest = [{ document_id: 'latest' }] as any
    const live = [{ document_id: 'live' }] as any
    expect(selectInspectorSources(live, [{ sources: old }, {}, { sources: latest }])).toBe(live)
    expect(selectInspectorSources([], [{ sources: old }, {}, { sources: latest }])).toBe(latest)
  })
})

describe('welcome prompt coordination', () => {
  it('creates and selects a session before exposing a welcome prompt', async () => {
    const calls: string[] = []

    await openWelcomePrompt('帮我规划接口', {
      available: true,
      createSession: async () => { calls.push('create'); return { id: 7 } },
      selectSession: async (session) => { calls.push(`select:${session.id}`) },
      setPrompt: (prompt) => { calls.push(`prompt:${prompt}`) },
      onUnavailable: () => calls.push('unavailable')
    })

    expect(calls).toEqual(['create', 'select:7', 'prompt:帮我规划接口'])
  })

  it('reports an unavailable prerequisite without creating a session', async () => {
    const calls: string[] = []
    const created = vi.fn()

    await openWelcomePrompt('基于知识库回答', {
      available: false,
      createSession: created,
      selectSession: async () => {},
      setPrompt: () => {},
      onUnavailable: () => calls.push('unavailable')
    })

    expect(created).not.toHaveBeenCalled()
    expect(calls).toEqual(['unavailable'])
  })

  it('does not expose the prompt when session creation fails', async () => {
    const setPrompt = vi.fn()

    await expect(openWelcomePrompt('总结文档', {
      available: true,
      createSession: async () => { throw new Error('offline') },
      selectSession: async () => {},
      setPrompt,
      onUnavailable: () => {}
    })).rejects.toThrow('offline')

    expect(setPrompt).not.toHaveBeenCalled()
  })
})

describe('createInspectorState', () => {
  it.each(['citation', 'artifact', 'memory', 'retrieval'] as const)('opens the %s inspector', (kind) => {
    const inspector = createInspectorState()

    inspector.open(kind)

    expect(inspector.snapshot.value).toEqual({ open: true, kind, pinned: false })
  })

  it('pins, closes and resets without retaining state across sessions', () => {
    const inspector = createInspectorState()
    inspector.open('artifact')
    inspector.pin(true)
    expect(inspector.snapshot.value).toEqual({ open: true, kind: 'artifact', pinned: true })

    inspector.close()
    expect(inspector.snapshot.value).toEqual({ open: false, kind: 'artifact', pinned: true })

    inspector.reset()
    expect(inspector.snapshot.value).toEqual({ open: false, kind: null, pinned: false })
  })
})

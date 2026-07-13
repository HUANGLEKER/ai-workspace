import { describe, expect, it } from 'vitest'
import { createInspectorState, groupConversations } from '../workspace'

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

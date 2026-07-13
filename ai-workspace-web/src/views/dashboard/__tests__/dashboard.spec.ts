import { describe, expect, it } from 'vitest'

import { buildQuickActions, mapDashboardActivity } from '../dashboard'

describe('dashboard view model', () => {
  it('builds the four primary quick actions for regular users', () => {
    const actions = buildQuickActions(false)

    expect(actions.map((action) => action.path)).toEqual([
      '/chat',
      '/knowledge/base',
      '/agent',
      '/workflow'
    ])
    expect(actions.every((action) => action.title.trim() && action.description.trim())).toBe(true)
  })

  it('keeps administrator-only operations out of the regular quick action set', () => {
    expect(buildQuickActions(false)).toHaveLength(4)
    expect(buildQuickActions(true).some((action) => action.admin)).toBe(true)
  })

  it('maps missing activity time without emitting an invalid date', () => {
    const activity = mapDashboardActivity({
      type: 'chats',
      title: '产品讨论',
      occurredAt: '',
      path: '/chat'
    })

    expect(activity.timeLabel).toBe('时间未知')
    expect(activity.timeLabel).not.toContain('Invalid')
  })

  it('maps unknown activity types to a safe neutral presentation', () => {
    const activity = mapDashboardActivity({
      type: 'future-resource',
      title: '新资源',
      occurredAt: '2026-07-13T10:00:00+08:00',
      path: '/future'
    })

    expect(activity.kindLabel).toBe('工作区活动')
    expect(activity.tone).toBe('neutral')
  })

  it('preserves failed activity status instead of presenting it as normal', () => {
    const activity = mapDashboardActivity({
      type: 'workflows',
      title: '日报生成',
      occurredAt: '2026-07-13T10:00:00+08:00',
      path: '/workflow',
      status: 'FAILED'
    })

    expect(activity.statusLabel).toBe('执行失败')
    expect(activity.tone).toBe('danger')
  })
})

import { describe, expect, it } from 'vitest'

import {
  buildQuickActions,
  mapDashboardActivity,
  mapDashboardService,
  resolveDashboardTarget
} from '../dashboard'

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
      resourceId: 1,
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
      resourceId: 1,
      type: 'future-resource',
      title: '新资源',
      occurredAt: '2026-07-13T10:00:00+08:00',
      path: '/future'
    })

    expect(activity.kindLabel).toBe('工作区活动')
    expect(activity.tone).toBe('neutral')
  })

  it('builds a knowledge-base target from its trusted type and real id', () => {
    expect(resolveDashboardTarget({ type: 'knowledge_base', resourceId: 42 })).toEqual({
      path: '/knowledge/document',
      query: { kbId: '42' }
    })
  })

  it('falls back to the knowledge domain when a knowledge-base id is missing', () => {
    expect(resolveDashboardTarget({ type: 'knowledgeBases' })).toEqual({ path: '/knowledge/base' })
  })

  it('does not trust an API-provided path for unknown resources', () => {
    expect(resolveDashboardTarget({ type: 'unknown', resourceId: 7, path: 'https://evil.example' })).toEqual({
      path: '/dashboard'
    })
  })

  it('preserves real health probe states', () => {
    expect(mapDashboardService({ name: 'MySQL', target: '', status: 'UP', latency: 3, message: null })).toMatchObject({
      key: 'mysql',
      displayStatus: 'UP',
      statusLabel: '正常',
      reportLabel: '探测延迟：3 ms'
    })
    expect(mapDashboardService({ name: 'Redis', target: '', status: 'DOWN', latency: 8, message: 'offline' })).toMatchObject({ displayStatus: 'DOWN', statusLabel: '异常' })
  })
})

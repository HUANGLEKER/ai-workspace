import { describe, expect, it } from 'vitest'
import {
  convergeMemoryPage,
  buildMemoryPageParams,
  createMemoryMutationGuard,
  createMemoryWorkspaceState,
  settleMemoryMutation,
  toMemoryCreatePayload,
  toMemoryUpdatePayload
} from '../workspace'

describe('memory workspace', () => {
  it('invalidates keyed mutations and rejects duplicate work', () => {
    const guard = createMemoryMutationGuard()
    const first = guard.run('danger')!
    expect(guard.busy('danger')).toBe(true)
    expect(guard.run('danger')).toBeNull()
    expect(guard.isActive(first)).toBe(true)
    guard.invalidate()
    expect(guard.active).toBe(false)
    expect(guard.generation).toBeGreaterThan(first.generation)
    expect(guard.isActive(first)).toBe(false)
    expect(guard.busy('danger')).toBe(false)
    expect(guard.run('danger')).toBeNull()
  })

  it('keeps the current selection while closing and reopening the panel', () => {
    const workspace = createMemoryWorkspaceState()
    workspace.open('detail', 7)
    workspace.close()
    expect(workspace.snapshot.value).toEqual({ open: false, kind: 'detail', id: 7 })
    workspace.open('edit', 7)
    expect(workspace.snapshot.value).toEqual({ open: true, kind: 'edit', id: 7 })
  })

  it('uses independent latest-wins request generations and rejects disposed work', () => {
    const workspace = createMemoryWorkspaceState()
    const firstList = workspace.issueRequest('list')
    const detail = workspace.issueRequest('detail', 7)
    const secondList = workspace.issueRequest('list')
    expect(workspace.acceptRequest(firstList, 'list')).toBe(false)
    expect(workspace.acceptRequest(secondList, 'list')).toBe(true)
    expect(workspace.acceptRequest(detail, 'detail', 7)).toBe(true)
    expect(workspace.acceptRequest(detail, 'detail', 8)).toBe(false)
    workspace.dispose()
    expect(workspace.acceptRequest(secondList, 'list')).toBe(false)
    expect(workspace.acceptRequest(detail, 'detail', 7)).toBe(false)
  })

  it('invalidates detail work when the selection changes without invalidating list work', () => {
    const workspace = createMemoryWorkspaceState()
    const list = workspace.issueRequest('list')
    workspace.open('detail', 7)
    const firstDetail = workspace.issueRequest('detail', 7)
    workspace.open('detail', 8)
    expect(workspace.acceptRequest(list, 'list')).toBe(true)
    expect(workspace.acceptRequest(firstDetail, 'detail', 7)).toBe(false)
  })

  it('creates a strict mutation payload without server-owned fields', () => {
    expect(toMemoryCreatePayload({
      id: 9,
      userId: 3,
      title: '偏好',
      content: '使用中文',
      memoryType: 'preference',
      scopeType: 'global',
      scopeId: 12,
      confidence: 0.9,
      sourceType: 'manual',
      status: 1,
      createTime: 'yesterday'
    })).toEqual({
      title: '偏好',
      content: '使用中文',
      memoryType: 'preference',
      scopeType: 'global',
      scopeId: 12,
      confidence: 0.9
    })
  })

  it('preserves server-owned source identity only for updates', () => {
    const source = {
      memoryType: 'session', scopeType: 'chat', content: 'summary',
      sourceType: 'chat', sourceId: 42, confidence: 0.8
    }
    expect(toMemoryCreatePayload(source)).not.toHaveProperty('sourceType')
    expect(toMemoryCreatePayload(source)).not.toHaveProperty('sourceId')
    expect(toMemoryUpdatePayload(source)).toEqual(source)
  })

  it('omits undefined optional mutation fields', () => {
    expect(toMemoryCreatePayload({ memoryType: 'project', scopeType: 'global', content: 'fact' }))
      .toEqual({ memoryType: 'project', scopeType: 'global', content: 'fact' })
  })

  it('does not report a failed mutation as successful', async () => {
    await expect(settleMemoryMutation(async () => { throw new Error('network') })).resolves.toBe(false)
    await expect(settleMemoryMutation(async () => undefined)).resolves.toBe(true)
  })

  it('converges pagination after disabling or deleting the last record', () => {
    expect(convergeMemoryPage(3, 12, 24)).toBe(2)
    expect(convergeMemoryPage(1, 12, 0)).toBe(1)
    expect(convergeMemoryPage(4, 12, 25)).toBe(3)
  })

  it('builds exact pagination and filter parameters without sentinel values', () => {
    expect(buildMemoryPageParams({ page: 3, size: 24 }, { keyword: '  fact  ', memoryType: 'all', status: '0' }))
      .toEqual({ page: 3, size: 24, keyword: 'fact', memoryType: undefined, status: 0 })
    expect(buildMemoryPageParams({ page: 1, size: 12 }, { keyword: '', memoryType: 'session', status: 'all' }))
      .toEqual({ page: 1, size: 12, keyword: undefined, memoryType: 'session', status: undefined })
  })
})

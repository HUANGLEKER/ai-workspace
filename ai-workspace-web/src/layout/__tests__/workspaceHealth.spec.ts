import { describe, expect, it } from 'vitest'
import { summarizeWorkspaceHealth } from '../workspaceHealth'

describe('workspace health', () => {
  it('reports healthy only when every dependency is up', () => {
    expect(summarizeWorkspaceHealth([{ status: 'UP' }, { status: 'UP' }])).toBe(true)
    expect(summarizeWorkspaceHealth([{ status: 'UP' }, { status: 'DOWN' }])).toBe(false)
  })

  it('keeps an empty probe result unresolved', () => {
    expect(summarizeWorkspaceHealth([])).toBeUndefined()
  })
})

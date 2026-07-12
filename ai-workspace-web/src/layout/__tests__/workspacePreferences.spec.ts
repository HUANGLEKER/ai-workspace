import { describe, expect, it } from 'vitest'
import { createWorkspacePreferences } from '../useWorkspacePreferences'

function createMemoryStorage() {
  const values = new Map<string, string>()

  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value)
  }
}

describe('workspace preferences', () => {
  it('uses safe defaults when no preferences were stored', () => {
    const preferences = createWorkspacePreferences(createMemoryStorage())

    expect(preferences.read()).toEqual({
      railCollapsed: false,
      contextPinned: false,
      density: 'comfortable'
    })
  })

  it('persists a partial update for a new instance', () => {
    const storage = createMemoryStorage()
    createWorkspacePreferences(storage).write({ railCollapsed: true })

    expect(createWorkspacePreferences(storage).read().railCollapsed).toBe(true)
  })

  it('falls back to defaults for damaged JSON without throwing', () => {
    const storage = createMemoryStorage()
    storage.setItem('ai-workspace:layout', '{broken')

    expect(() => createWorkspacePreferences(storage).read()).not.toThrow()
    expect(createWorkspacePreferences(storage).read()).toEqual({
      railCollapsed: false,
      contextPinned: false,
      density: 'comfortable'
    })
  })

  it('replaces invalid fields and density with safe defaults', () => {
    const storage = createMemoryStorage()
    storage.setItem('ai-workspace:layout', JSON.stringify({
      railCollapsed: 'yes',
      contextPinned: 1,
      density: 'tiny'
    }))

    expect(createWorkspacePreferences(storage).read()).toEqual({
      railCollapsed: false,
      contextPinned: false,
      density: 'comfortable'
    })
  })
})

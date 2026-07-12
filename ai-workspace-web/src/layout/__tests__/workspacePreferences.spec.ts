import { describe, expect, it } from 'vitest'
import {
  createWorkspacePreferences,
  useWorkspacePreferences
} from '../useWorkspacePreferences'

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

  it('keeps composable instances using the same storage in sync', () => {
    const storage = createMemoryStorage()
    const first = useWorkspacePreferences(storage)
    const second = useWorkspacePreferences(storage)

    first.setRailCollapsed(true)

    expect(second.preferences.value.railCollapsed).toBe(true)
  })

  it('updates preferences when storage access throws', () => {
    const storage = {
      getItem: () => { throw new DOMException('denied', 'SecurityError') },
      setItem: () => { throw new DOMException('full', 'QuotaExceededError') }
    }
    const workspace = useWorkspacePreferences(storage)

    workspace.setRailCollapsed(true)
    expect(() => workspace.setContextPinned(true)).not.toThrow()
    expect(workspace.preferences.value.railCollapsed).toBe(true)
    expect(workspace.preferences.value.contextPinned).toBe(true)
  })

  it('isolates default instances when browser storage is unavailable', () => {
    const descriptor = Object.getOwnPropertyDescriptor(window, 'localStorage')
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get: () => { throw new DOMException('denied', 'SecurityError') }
    })

    try {
      const first = useWorkspacePreferences()
      const second = useWorkspacePreferences()

      first.setRailCollapsed(true)

      expect(second.preferences.value.railCollapsed).toBe(false)
    } finally {
      if (descriptor) Object.defineProperty(window, 'localStorage', descriptor)
    }
  })
})

import { ref } from 'vue'

export type WorkspaceDensity = 'comfortable' | 'compact'

export interface WorkspacePreferences {
  railCollapsed: boolean
  contextPinned: boolean
  density: WorkspaceDensity
}

export interface WorkspacePreferencesStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export const workspacePreferencesDefaults: WorkspacePreferences = {
  railCollapsed: false,
  contextPinned: false,
  density: 'comfortable'
}

const storageKey = 'ai-workspace:layout'

function validatePreferences(value: unknown): WorkspacePreferences {
  const candidate = value && typeof value === 'object'
    ? value as Partial<Record<keyof WorkspacePreferences, unknown>>
    : {}

  return {
    railCollapsed: typeof candidate.railCollapsed === 'boolean'
      ? candidate.railCollapsed
      : workspacePreferencesDefaults.railCollapsed,
    contextPinned: typeof candidate.contextPinned === 'boolean'
      ? candidate.contextPinned
      : workspacePreferencesDefaults.contextPinned,
    density: candidate.density === 'compact' || candidate.density === 'comfortable'
      ? candidate.density
      : workspacePreferencesDefaults.density
  }
}

export function createWorkspacePreferences(storage: WorkspacePreferencesStorage) {
  function read(): WorkspacePreferences {
    try {
      const stored = storage.getItem(storageKey)
      return stored === null
        ? { ...workspacePreferencesDefaults }
        : validatePreferences(JSON.parse(stored))
    } catch {
      return { ...workspacePreferencesDefaults }
    }
  }

  function write(patch: Partial<WorkspacePreferences>): WorkspacePreferences {
    const preferences = validatePreferences({ ...read(), ...patch })
    storage.setItem(storageKey, JSON.stringify(preferences))
    return preferences
  }

  return { read, write }
}

const fallbackStorage: WorkspacePreferencesStorage = {
  getItem: () => null,
  setItem: () => undefined
}

export function useWorkspacePreferences() {
  const storage = typeof window === 'undefined' ? fallbackStorage : window.localStorage
  const persisted = createWorkspacePreferences(storage)
  const preferences = ref(persisted.read())

  function update(patch: Partial<WorkspacePreferences>) {
    preferences.value = persisted.write(patch)
  }

  return {
    preferences,
    setRailCollapsed: (railCollapsed: boolean) => update({ railCollapsed }),
    setContextPinned: (contextPinned: boolean) => update({ contextPinned }),
    setDensity: (density: WorkspaceDensity) => update({ density })
  }
}

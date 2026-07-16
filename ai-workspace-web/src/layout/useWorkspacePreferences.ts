import { ref, type Ref } from 'vue'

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
    try {
      storage.setItem(storageKey, JSON.stringify(preferences))
    } catch {
      // Storage may be unavailable or full. Keep the in-memory preference usable.
    }
    return preferences
  }

  return { read, write }
}

function createFallbackStorage(): WorkspacePreferencesStorage {
  return {
    getItem: () => null,
    setItem: () => undefined
  }
}

const sharedPreferences = new WeakMap<WorkspacePreferencesStorage, Ref<WorkspacePreferences>>()

function getBrowserStorage(): WorkspacePreferencesStorage | undefined {
  try {
    return typeof window === 'undefined' ? undefined : window.localStorage
  } catch {
    return undefined
  }
}

export function useWorkspacePreferences(storage?: WorkspacePreferencesStorage) {
  const browserStorage = storage === undefined ? getBrowserStorage() : undefined
  const resolvedStorage = storage ?? browserStorage ?? createFallbackStorage()
  const shouldShare = storage !== undefined || browserStorage !== undefined
  const persisted = createWorkspacePreferences(resolvedStorage)
  let preferences = shouldShare ? sharedPreferences.get(resolvedStorage) : undefined
  if (!preferences) {
    preferences = ref(persisted.read())
    if (shouldShare) sharedPreferences.set(resolvedStorage, preferences)
  }

  function update(patch: Partial<WorkspacePreferences>) {
    preferences!.value = persisted.write({ ...preferences!.value, ...patch })
  }

  return {
    preferences,
    setRailCollapsed: (railCollapsed: boolean) => update({ railCollapsed }),
    setContextPinned: (contextPinned: boolean) => update({ contextPinned }),
    setDensity: (density: WorkspaceDensity) => update({ density })
  }
}

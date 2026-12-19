import '@testing-library/jest-dom/vitest'

function createMemoryStorage(): Storage {
  const store = new Map<string, string>()
  return {
    get length() {
      return store.size
    },
    clear() {
      store.clear()
    },
    getItem(key: string) {
      const normalized = String(key)
      return store.has(normalized) ? (store.get(normalized) ?? null) : null
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null
    },
    removeItem(key: string) {
      store.delete(String(key))
    },
    setItem(key: string, value: string) {
      store.set(String(key), String(value))
    },
  }
}

function readStorageCandidate(target: unknown, name: 'localStorage' | 'sessionStorage'): unknown {
  if (!target || typeof target !== 'object') return undefined
  try {
    return (target as Record<string, unknown>)[name]
  } catch {
    return undefined
  }
}

function isWorkingStorage(candidate: unknown): candidate is Storage {
  if (!candidate || typeof candidate !== 'object') return false
  const storage = candidate as Partial<Storage>
  return (
    typeof storage.getItem === 'function' &&
    typeof storage.setItem === 'function' &&
    typeof storage.removeItem === 'function' &&
    typeof storage.clear === 'function'
  )
}

function ensureStorage(name: 'localStorage' | 'sessionStorage') {
  const winCandidate =
    typeof window !== 'undefined' ? readStorageCandidate(window, name) : undefined
  const globalCandidate = readStorageCandidate(globalThis, name)
  if (isWorkingStorage(winCandidate) && isWorkingStorage(globalCandidate)) return

  const resolved = isWorkingStorage(winCandidate)
    ? winCandidate
    : isWorkingStorage(globalCandidate)
      ? globalCandidate
      : createMemoryStorage()

  Object.defineProperty(globalThis, name, {
    configurable: true,
    writable: true,
    value: resolved,
  })
  if (typeof window !== 'undefined') {
    Object.defineProperty(window, name, {
      configurable: true,
      writable: true,
      value: resolved,
    })
  }
}

ensureStorage('localStorage')
ensureStorage('sessionStorage')

if (typeof window !== 'undefined' && typeof window.matchMedia !== 'function') {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }),
  })
}

import { computed, ref } from 'vue'
import type { MemoryCreatePayload, MemoryItem, MemoryPageParams, MemoryUpdatePayload } from '@/api/memory'

export type MemoryPanelKind = 'detail' | 'edit' | 'create'
export type MemoryRequestChannel = 'list' | 'detail'
export type MemoryRequestTicket = {
  channel: MemoryRequestChannel
  generation: number
  contextGeneration: number
  id: number | null
}
export type MemoryMutationTicket = { key: string; generation: number }

export function createMemoryMutationGuard() {
  let active = true
  let generation = 0
  const running = new Map<string, number>()

  function run(key: string): MemoryMutationTicket | null {
    if (!active || running.has(key)) return null
    const ticket = { key, generation: ++generation }
    running.set(key, ticket.generation)
    return ticket
  }

  function isActive(ticket: MemoryMutationTicket) {
    return active && running.get(ticket.key) === ticket.generation
  }

  function busy(key: string) { return running.has(key) }

  function finish(ticket: MemoryMutationTicket) {
    if (running.get(ticket.key) === ticket.generation) running.delete(ticket.key)
  }

  function invalidate() {
    active = false
    generation++
    running.clear()
  }

  return {
    get active() { return active },
    get generation() { return generation },
    run,
    isActive,
    busy,
    finish,
    invalidate
  }
}

export function toMemoryCreatePayload(source: MemoryItem): MemoryCreatePayload {
  const payload: MemoryCreatePayload = {
    memoryType: source.memoryType,
    scopeType: source.scopeType,
    content: source.content
  }
  if (source.title !== undefined) payload.title = source.title
  if (source.scopeId !== undefined) payload.scopeId = source.scopeId
  if (source.confidence !== undefined) payload.confidence = source.confidence
  return payload
}

export function toMemoryUpdatePayload(source: MemoryItem): MemoryUpdatePayload {
  const payload: MemoryUpdatePayload = toMemoryCreatePayload(source)
  if (source.sourceType !== undefined) payload.sourceType = source.sourceType
  if (source.sourceId !== undefined) payload.sourceId = source.sourceId
  return payload
}

export async function settleMemoryMutation(action: () => Promise<unknown>): Promise<boolean> {
  try {
    await action()
    return true
  } catch {
    return false
  }
}

export function convergeMemoryPage(currentPage: number, pageSize: number, total: number) {
  return Math.min(Math.max(1, currentPage), Math.max(1, Math.ceil(total / pageSize)))
}

export function buildMemoryPageParams(
  page: { page: number; size: number },
  filters: { keyword: string; memoryType: string; status: string }
): MemoryPageParams {
  return {
    page: page.page,
    size: page.size,
    keyword: filters.keyword.trim() || undefined,
    memoryType: filters.memoryType === 'all' ? undefined : filters.memoryType,
    status: filters.status === 'all' ? undefined : Number(filters.status)
  }
}

export function createMemoryWorkspaceState() {
  const panelOpen = ref(false)
  const kind = ref<MemoryPanelKind>('detail')
  const id = ref<number | null>(null)
  const snapshot = computed(() => ({ open: panelOpen.value, kind: kind.value, id: id.value }))
  const requestGenerations = new Map<MemoryRequestChannel, number>()
  let contextGeneration = 0
  let disposed = false

  function open(nextKind: MemoryPanelKind, nextId: number | null = null) {
    if (id.value !== nextId) contextGeneration++
    kind.value = nextKind
    id.value = nextId
    panelOpen.value = true
  }

  function close() { panelOpen.value = false }

  function issueRequest(channel: MemoryRequestChannel, requestId: number | null = null): MemoryRequestTicket {
    const generation = (requestGenerations.get(channel) || 0) + 1
    requestGenerations.set(channel, generation)
    return { channel, generation, contextGeneration: channel === 'detail' ? contextGeneration : 0, id: requestId }
  }

  function acceptRequest(ticket: MemoryRequestTicket, channel: MemoryRequestChannel, requestId: number | null = null) {
    return !disposed && ticket.channel === channel && ticket.id === requestId &&
      ticket.generation === requestGenerations.get(channel) &&
      (channel === 'list' || ticket.contextGeneration === contextGeneration)
  }

  function dispose() {
    disposed = true
    contextGeneration++
    panelOpen.value = false
  }

  return { snapshot, open, close, issueRequest, acceptRequest, dispose }
}

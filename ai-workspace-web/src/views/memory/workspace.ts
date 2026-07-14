import { computed, ref } from 'vue'
import type { MemoryItem } from '@/api/memory'

export type MemoryPanelKind = 'detail' | 'edit' | 'create'
export type MemoryRequestChannel = 'list' | 'detail'
export type MemoryRequestTicket = {
  channel: MemoryRequestChannel
  generation: number
  contextGeneration: number
  id: number | null
}

export type MemoryMutationPayload = Pick<MemoryItem, 'memoryType' | 'scopeType' | 'content'> & {
  title?: string
  scopeId?: number
  importance?: number
  confidence?: number
}

type MemoryMutationSource = MemoryItem & { importance?: number }

export function toMemoryMutationPayload(source: MemoryMutationSource): MemoryMutationPayload {
  const payload: MemoryMutationPayload = {
    memoryType: source.memoryType,
    scopeType: source.scopeType,
    content: source.content
  }
  if (source.title !== undefined) payload.title = source.title
  if (source.scopeId !== undefined) payload.scopeId = source.scopeId
  if (source.importance !== undefined) payload.importance = source.importance
  if (source.confidence !== undefined) payload.confidence = source.confidence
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

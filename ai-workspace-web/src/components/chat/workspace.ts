import { computed, ref } from 'vue'

export type ConversationLike = { id: number; title: string; updateTime: string }
export type ConversationGroup<T extends ConversationLike> = { key: 'today' | 'yesterday' | 'last7Days' | 'last30Days'; label: string; sessions: T[] }

export function groupConversations<T extends ConversationLike>(sessions: T[], now = new Date()): ConversationGroup<T>[] {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  const groups: ConversationGroup<T>[] = [
    { key: 'today', label: '今天', sessions: [] }, { key: 'yesterday', label: '昨天', sessions: [] },
    { key: 'last7Days', label: '最近 7 天', sessions: [] }, { key: 'last30Days', label: '最近 30 天', sessions: [] }
  ]
  sessions.forEach((session) => {
    const days = Math.floor((start - new Date(session.updateTime).setHours(0, 0, 0, 0)) / 86_400_000)
    const index = days <= 0 ? 0 : days === 1 ? 1 : days < 7 ? 2 : 3
    groups[index].sessions.push(session)
  })
  return groups.filter((group) => group.sessions.length)
}

export type InspectorKind = 'citation' | 'artifact' | 'memory' | 'retrieval'

export function createInspectorState() {
  const activeKind = ref<InspectorKind | null>(null)
  const opened = ref(false)
  const pinned = ref(false)
  const snapshot = computed(() => ({ open: opened.value, kind: activeKind.value, pinned: pinned.value }))

  return {
    snapshot,
    open(kind: InspectorKind) {
      activeKind.value = kind
      opened.value = true
    },
    pin(value = true) {
      pinned.value = value
    },
    close() {
      opened.value = false
    },
    reset() {
      activeKind.value = null
      opened.value = false
      pinned.value = false
    }
  }
}

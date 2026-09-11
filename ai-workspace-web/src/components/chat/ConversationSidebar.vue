<template>
  <div class="flex h-full flex-col p-3">
    <slot name="top" />
    <div class="relative mt-3 mb-4"><Search class="absolute left-3 top-2.5 h-4 w-4 text-zinc-400" /><input v-model="query" class="h-9 w-full rounded-lg border border-transparent bg-zinc-100/60 pl-9 pr-3 text-sm text-zinc-700 outline-none transition-all hover:bg-zinc-100 focus:bg-white focus:border-zinc-200 focus:shadow-sm dark:bg-zinc-800/60 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:focus:border-zinc-700 dark:focus:bg-zinc-900" placeholder="搜索对话" /></div>
    <div class="min-h-0 flex-1 overflow-y-auto">
      <section v-for="group in groups" :key="group.key" class="mb-4">
        <h3 class="px-2 text-xs font-medium text-zinc-400">{{ group.label }}</h3>
        <div v-for="session in group.sessions" :key="session.id" class="group mt-1 flex items-center gap-2 rounded-lg px-2 py-2 text-sm" :class="session.id === currentId ? 'border-l-2 border-primary bg-primary/10 text-primary' : 'text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800'">
          <input
            v-if="renamingId === session.id"
            ref="renameInputs"
            v-model="renameText"
            aria-label="会话名称"
            class="min-w-0 flex-1 rounded-md border border-primary bg-white px-1.5 py-0.5 text-sm text-zinc-900 outline-none focus:ring-2 focus:ring-primary/30 dark:bg-zinc-800 dark:text-zinc-100"
            @keydown="onRenameKeydown(session, $event)"
            @blur="commitRename(session)"
          />
          <button v-else ref="titleButtons" :data-session-id="session.id" class="flex min-w-0 flex-1 items-center gap-2 text-left" @click="$emit('select', session)"><Pin v-if="session.pinned" class="h-3.5 w-3.5 shrink-0" /><Star v-else-if="session.favorite" class="h-3.5 w-3.5 shrink-0 fill-current" /><MessageSquare v-else class="h-3.5 w-3.5 shrink-0" /><span class="truncate">{{ session.title }}</span></button>
          <AppDropdown :items="menuItems(session)" :restore-focus="renamingId !== session.id" @select="handleMenu(session, $event)" @close-auto-focus="focusRenameInput(session)"><button :class="renamingId === session.id ? 'invisible' : 'opacity-0 group-hover:opacity-100 focus:opacity-100'" class="rounded-md p-1 hover:bg-zinc-200 dark:hover:bg-zinc-700" aria-label="会话更多操作"><MoreHorizontal class="h-3.5 w-3.5" /></button></AppDropdown>
        </div>
      </section>
    </div>
  </div>
</template>
<script setup lang="ts" generic="T extends { id: number; title: string; updateTime: string; pinned: boolean; favorite: boolean }">
import { computed, nextTick, ref } from 'vue'
import { MessageSquare, MoreHorizontal, Search, Pin, Star, Pencil, Trash2 } from 'lucide-vue-next'
import { AppDropdown, type DropdownItem } from '@/components/ui'
import { groupConversations } from './workspace'
const props = defineProps<{ sessions: T[]; currentId: number | null }>()
const emit = defineEmits<{ select: [session: T]; rename: [session: T, title: string]; delete: [id: number]; preferences: [session: T, preferences: { pinned: boolean; favorite: boolean }] }>()
const query = ref('')
const renamingId = ref<number | null>(null)
const renameText = ref('')
const renameInputs = ref<HTMLInputElement[]>([])
const titleButtons = ref<HTMLButtonElement[]>([])
const groups = computed(() => groupConversations(props.sessions.filter((s) => s.title.toLowerCase().includes(query.value.toLowerCase())).sort((a, b) => Number(b.pinned) - Number(a.pinned))))
function menuItems(session: T): DropdownItem[] { return [{ key: 'pin', label: session.pinned ? '取消置顶' : '置顶', icon: Pin }, { key: 'favorite', label: session.favorite ? '取消收藏' : '收藏', icon: Star }, { key: 'rename', label: '重命名', icon: Pencil, divided: true }, { key: 'delete', label: '删除', icon: Trash2, danger: true }] }
function handleMenu(session: T, key: string) {
  if (key === 'pin') emit('preferences', session, { pinned: !session.pinned, favorite: session.favorite })
  else if (key === 'favorite') emit('preferences', session, { pinned: session.pinned, favorite: !session.favorite })
  else if (key === 'delete') emit('delete', session.id)
  else if (key === 'rename') {
    renamingId.value = session.id
    renameText.value = session.title
  }
}
function focusRenameInput(session: T) {
  if (renamingId.value !== session.id) return
  // Wait until the menu releases its focus trap before focusing the inline editor.
  nextTick(() => { renameInputs.value[0]?.focus(); renameInputs.value[0]?.select() })
}
function commitRename(session: T) {
  if (renamingId.value !== session.id) return
  const title = renameText.value.trim()
  renamingId.value = null
  if (title && title !== session.title) emit('rename', session, title)
}
function onRenameKeydown(session: T, event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229) return
  if (event.key !== 'Enter' && event.key !== 'Escape') return
  event.preventDefault()
  event.stopPropagation()
  if (event.key === 'Enter') commitRename(session)
  else renamingId.value = null
  nextTick(() => titleButtons.value.find(button => button.dataset.sessionId === String(session.id))?.focus())
}
</script>

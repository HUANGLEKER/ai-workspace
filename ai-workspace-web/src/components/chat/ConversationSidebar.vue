<template>
  <div class="flex h-full flex-col p-3">
    <slot name="top" />
    <div class="relative my-3"><Search class="absolute left-3 top-2.5 h-4 w-4 text-zinc-400" /><input v-model="query" class="h-9 w-full rounded-lg bg-zinc-100 pl-9 pr-3 text-sm outline-none dark:bg-zinc-800" placeholder="搜索对话" /></div>
    <div class="min-h-0 flex-1 overflow-y-auto">
      <section v-for="group in groups" :key="group.key" class="mb-4">
        <h3 class="px-2 text-xs font-medium text-zinc-400">{{ group.label }}</h3>
        <div v-for="session in group.sessions" :key="session.id" class="group mt-1 flex items-center gap-2 rounded-lg px-2 py-2 text-sm" :class="session.id === currentId ? 'border-l-2 border-primary bg-primary/10 text-primary' : 'text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800'">
          <button class="flex min-w-0 flex-1 items-center gap-2 text-left" @click="$emit('select', session)"><Pin v-if="session.pinned" class="h-3.5 w-3.5 shrink-0" /><Star v-else-if="session.favorite" class="h-3.5 w-3.5 shrink-0 fill-current" /><MessageSquare v-else class="h-3.5 w-3.5 shrink-0" /><span class="truncate">{{ session.title }}</span></button>
          <AppDropdown :items="menuItems(session)" @select="handleMenu(session, $event)"><button class="rounded-md p-1 opacity-0 hover:bg-zinc-200 group-hover:opacity-100 dark:hover:bg-zinc-700" aria-label="会话更多操作"><MoreHorizontal class="h-3.5 w-3.5" /></button></AppDropdown>
        </div>
      </section>
    </div>
  </div>
</template>
<script setup lang="ts" generic="T extends { id: number; title: string; updateTime: string; pinned: boolean; favorite: boolean }">
import { computed, ref } from 'vue'
import { MessageSquare, MoreHorizontal, Search, Pin, Star, Pencil, Trash2 } from 'lucide-vue-next'
import { AppDropdown, type DropdownItem } from '@/components/ui'
import { groupConversations } from './workspace'
const props = defineProps<{ sessions: T[]; currentId: number | null }>()
const emit = defineEmits<{ select: [session: T]; rename: [session: T, title: string]; delete: [id: number]; preferences: [session: T, preferences: { pinned: boolean; favorite: boolean }] }>()
const query = ref('')
const groups = computed(() => groupConversations(props.sessions.filter((s) => s.title.toLowerCase().includes(query.value.toLowerCase())).sort((a, b) => Number(b.pinned) - Number(a.pinned))))
function menuItems(session: T): DropdownItem[] { return [{ key: 'pin', label: session.pinned ? '取消置顶' : '置顶', icon: Pin }, { key: 'favorite', label: session.favorite ? '取消收藏' : '收藏', icon: Star }, { key: 'rename', label: '重命名', icon: Pencil, divided: true }, { key: 'delete', label: '删除', icon: Trash2, danger: true }] }
function handleMenu(session: T, key: string) { if (key === 'pin') emit('preferences', session, { pinned: !session.pinned, favorite: session.favorite }); else if (key === 'favorite') emit('preferences', session, { pinned: session.pinned, favorite: !session.favorite }); else if (key === 'delete') emit('delete', session.id); else { const title = window.prompt('重命名会话', session.title)?.trim(); if (title && title !== session.title) emit('rename', session, title) } }
</script>

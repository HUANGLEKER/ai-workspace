<template><div class="flex h-full flex-col p-3"><slot name="top" /><div class="relative my-3"><Search class="absolute left-3 top-2.5 h-4 w-4 text-zinc-400" /><input v-model="query" class="h-9 w-full rounded-lg bg-zinc-100 pl-9 pr-3 text-sm outline-none dark:bg-zinc-800" placeholder="搜索对话" /></div><div class="min-h-0 flex-1 overflow-y-auto"><section v-for="group in groups" :key="group.key" class="mb-4"><h3 class="px-2 text-xs font-medium text-zinc-400">{{ group.label }}</h3><button v-for="session in group.sessions" :key="session.id" class="group mt-1 flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm" :class="session.id === currentId ? 'border-l-2 border-primary bg-primary/10 text-primary' : 'text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800'" @click="$emit('select', session)"><MessageSquare class="h-3.5 w-3.5 shrink-0" /><span class="flex-1 truncate">{{ session.title }}</span><MoreHorizontal class="h-3.5 w-3.5 opacity-0 group-hover:opacity-100" /></button></section></div></div></template>
<script setup lang="ts" generic="T extends { id: number; title: string; updateTime: string }">
import { computed, ref } from 'vue'
import { MessageSquare, MoreHorizontal, Search } from 'lucide-vue-next'
import { groupConversations } from './workspace'
const props = defineProps<{ sessions: T[]; currentId: number | null }>()
defineEmits<{ select: [session: T] }>()
const query = ref('')
const groups = computed(() => groupConversations(props.sessions.filter((session) => session.title.toLowerCase().includes(query.value.toLowerCase()))))
</script>

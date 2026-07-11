<template><header class="flex h-14 shrink-0 items-center gap-2 border-b border-line px-5"><div class="min-w-0 flex-1"><h1 class="truncate text-sm font-semibold">{{ title }}</h1><p v-if="scopeLabel" class="truncate text-xs text-zinc-500">{{ scopeLabel }}</p></div><span v-if="model" class="rounded-md bg-zinc-100 px-2 py-1 text-xs dark:bg-zinc-800">{{ model }}</span><span v-if="webSearch" class="rounded-md bg-emerald-50 px-2 py-1 text-xs text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">联网</span><span v-if="useMemory" class="rounded-md bg-primary/10 px-2 py-1 text-xs text-primary">Memory</span><button class="rounded-md p-2 hover:bg-zinc-100 dark:hover:bg-zinc-800" title="分享" @click="$emit('share')"><Share2 class="h-4 w-4" /></button><button class="rounded-md p-2 hover:bg-zinc-100 dark:hover:bg-zinc-800" title="导出 Markdown" @click="$emit('export')"><Download class="h-4 w-4" /></button></header></template>
<script setup lang="ts">
import { Download, Share2 } from 'lucide-vue-next'
defineProps<{ title: string; scopeLabel?: string; model?: string; webSearch?: boolean; useMemory?: boolean }>()
defineEmits<{ share: []; export: [] }>()
</script>

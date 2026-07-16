<template>
  <div class="flex flex-1 overflow-hidden bg-surface">
    <aside class="hidden w-[72px] shrink-0 flex-col items-center gap-3 bg-zinc-950 py-4 text-zinc-400 lg:flex"><Sparkles class="mb-3 text-primary" /><slot name="rail" /></aside>
    <aside class="relative shrink-0 overflow-hidden border-r border-line bg-surface-sunken transition-[width] duration-200" :class="sidebarOpen ? 'w-[280px]' : 'w-0'">
      <div class="h-full w-[280px]"><slot name="sidebar" /></div>
      <button class="absolute bottom-3 right-3 rounded-lg p-2 text-zinc-500 hover:bg-zinc-200 dark:hover:bg-zinc-800" :aria-label="sidebarOpen ? '收起会话列表' : '展开会话列表'" @click="sidebarOpen = !sidebarOpen"><PanelLeftClose v-if="sidebarOpen" class="h-4 w-4" /><PanelLeftOpen v-else class="h-4 w-4" /></button>
    </aside>
    <main class="min-w-0 flex-1 overflow-hidden"><slot name="workspace" /></main>
    <ContextPanel
      :open="contextOpen"
      :title="contextTitle"
      :mode="contextPinned ? 'pinned' : 'overlay'"
      @close="emit('contextClose')"
      @pin-change="emit('contextPin', $event)"
    ><slot name="context" /></ContextPanel>
  </div>
</template>
<script setup lang="ts">
import { ref } from 'vue'
import { PanelLeftClose, PanelLeftOpen, Sparkles } from 'lucide-vue-next'
import ContextPanel from '@/layout/components/ContextPanel.vue'
withDefaults(defineProps<{ contextOpen?: boolean; contextPinned?: boolean; contextTitle?: string }>(), {
  contextOpen: false,
  contextPinned: false,
  contextTitle: '上下文'
})
const emit = defineEmits<{ contextClose: []; contextPin: [value: boolean] }>()
const sidebarOpen = ref(true)
</script>

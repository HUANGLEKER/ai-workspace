<template>
  <div class="flex min-h-0 flex-1 flex-col overflow-hidden bg-surface">
    <div class="flex shrink-0 border-b border-line px-3 py-1">
      <button class="flex min-h-10 items-center gap-2 rounded-lg px-2 text-sm text-zinc-600 hover:bg-zinc-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary dark:text-zinc-300 dark:hover:bg-zinc-800" :aria-label="sidebarOpen ? '收起会话列表' : '展开会话列表'" :aria-expanded="sidebarOpen" @click="sidebarOpen = !sidebarOpen"><PanelLeftClose v-if="sidebarOpen" class="h-4 w-4" /><PanelLeftOpen v-else class="h-4 w-4" />会话列表</button>
    </div>
    <div class="flex min-h-0 flex-1 overflow-hidden">
    <aside v-if="!mobile && sidebarOpen" class="relative z-10 w-[280px] shrink-0 overflow-hidden bg-surface-sunken shadow-[1px_0_10px_rgba(0,0,0,0.02)]">
      <div class="h-full w-[280px]"><slot name="sidebar" /></div>
    </aside>
    <main class="min-w-0 flex-1 overflow-hidden"><slot name="workspace" /></main>
    <ContextPanel v-if="mobile" :open="sidebarOpen" title="会话列表" mode="overlay" :show-pin="false" @close="sidebarOpen = false"><slot name="sidebar" /></ContextPanel>
    <ContextPanel
      :open="contextOpen"
      :title="contextTitle"
      :mode="contextPinned ? 'pinned' : 'overlay'"
      @close="emit('contextClose')"
      @pin-change="emit('contextPin', $event)"
    ><slot name="context" /></ContextPanel>
    </div>
  </div>
</template>
<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'
import { PanelLeftClose, PanelLeftOpen } from 'lucide-vue-next'
import ContextPanel from '@/layout/components/ContextPanel.vue'
withDefaults(defineProps<{ contextOpen?: boolean; contextPinned?: boolean; contextTitle?: string }>(), {
  contextOpen: false,
  contextPinned: false,
  contextTitle: '上下文'
})
const emit = defineEmits<{ contextClose: []; contextPin: [value: boolean] }>()
const media = window.matchMedia('(max-width: 767px)')
const mobile = ref(media.matches)
const sidebarOpen = ref(!mobile.value)
function onViewportChange(event: MediaQueryListEvent) {
  mobile.value = event.matches
  sidebarOpen.value = !event.matches
}
media.addEventListener('change', onViewportChange)
onBeforeUnmount(() => media.removeEventListener('change', onViewportChange))
</script>

<template>
  <div v-if="memories.length" class="rounded-xl border border-line bg-surface p-3">
    <div class="mb-2 text-xs font-medium text-ink-muted">本次使用的记忆（{{ memories.length }}）</div>
    <ul class="space-y-1 text-sm text-ink"><li v-for="memory in memories" :key="memory.memoryId || memory.memory_id || memory.content">{{ memory.title || memory.content }}</li></ul>
  </div>
</template>

<script setup lang="ts">
import type { MemoryReference } from '@/api/memory'
defineProps<{ memories: MemoryReference[] }>()
</script>

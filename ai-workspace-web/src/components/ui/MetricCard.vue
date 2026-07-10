<template>
  <div
    class="rounded-panel border border-line bg-surface-raised p-5 shadow-panel transition-[transform,box-shadow] duration-200 hover:-translate-y-0.5 hover:shadow-float"
  >
    <div class="flex items-start justify-between gap-3">
      <div class="min-w-0">
        <p class="truncate text-sm text-ink-muted">{{ label }}</p>
        <div class="mt-2 truncate text-2xl font-semibold tracking-[-0.03em] text-ink">
          {{ value }}
        </div>
      </div>
      <div v-if="icon" class="flex h-10 w-10 shrink-0 items-center justify-center rounded-control bg-accent text-accent-fg">
        <component :is="icon" class="h-4.5 w-4.5" />
      </div>
    </div>
    <p v-if="hint" class="mt-3 truncate text-xs text-ink-muted">{{ hint }}</p>
  </div>
</template>

<script setup lang="ts">
import type { Component } from 'vue'

defineProps<{
  label: string
  value: number | string
  hint?: string
  icon?: Component
}>()
</script>

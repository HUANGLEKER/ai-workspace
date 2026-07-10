<template>
  <article
    class="flex h-full flex-col rounded-panel border border-line bg-surface-raised p-5 shadow-panel transition-all duration-200 ease-out hover:-translate-y-0.5 hover:shadow-float"
  >
    <div class="flex items-start gap-3">
      <div v-if="icon" class="flex h-10 w-10 shrink-0 items-center justify-center rounded-control bg-accent text-accent-fg">
        <component :is="icon" class="h-5 w-5" />
      </div>
      <div class="min-w-0 flex-1">
        <h2 class="truncate text-sm font-semibold text-ink">{{ title }}</h2>
        <p v-if="description" class="mt-1 line-clamp-2 text-sm leading-6 text-ink-muted">
          {{ description }}
        </p>
      </div>
    </div>

    <div v-if="$slots.meta" class="mt-4 flex flex-wrap gap-x-3 gap-y-1 text-xs text-zinc-400 dark:text-zinc-500">
      <slot name="meta" />
    </div>

    <div v-if="$slots.actions" class="mt-4 flex flex-wrap gap-2 border-t border-line pt-3">
      <slot name="actions" />
    </div>
  </article>
</template>

<script setup lang="ts">
import type { Component } from 'vue'

defineProps<{
  title: string
  description?: string
  icon?: Component
}>()
</script>

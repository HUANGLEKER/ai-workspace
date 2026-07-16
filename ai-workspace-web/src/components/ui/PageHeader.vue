<template>
  <div class="flex flex-col sm:flex-row sm:items-start sm:justify-between" :class="compact ? 'gap-3' : 'gap-4'">
    <div class="flex min-w-0 items-start gap-3">
      <div
        v-if="icon"
        class="mt-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-panel bg-primary text-primary-fg shadow-sm"
      >
        <component :is="icon" class="h-5 w-5" />
      </div>
      <div class="min-w-0">
        <p v-if="eyebrow" class="mb-1 text-xs font-semibold uppercase tracking-[0.12em] text-primary">
          {{ eyebrow }}
        </p>
        <h1 class="truncate font-semibold tracking-[-0.02em] text-ink" :class="compact ? 'text-xl' : 'text-2xl'">{{ title }}</h1>
        <p v-if="description" class="mt-1.5 max-w-3xl text-sm leading-6 text-ink-muted">
          {{ description }}
        </p>
      </div>
    </div>

    <div v-if="$slots.actions" role="group" data-page-header-actions aria-label="页面操作" class="flex shrink-0 flex-wrap items-center gap-2">
      <slot name="actions" />
    </div>
  </div>
</template>

<script setup lang="ts">
import type { Component } from 'vue'

defineProps<{
  title: string
  description?: string
  icon?: Component
  eyebrow?: string
  compact?: boolean
}>()
</script>

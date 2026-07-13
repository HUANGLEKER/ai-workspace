<template>
  <section class="flex min-w-0 flex-col gap-4" :aria-labelledby="headingId">
    <header class="flex flex-wrap items-start justify-between gap-3">
      <div class="min-w-0">
        <h2 :id="headingId" class="text-lg font-semibold text-ink">{{ title }}</h2>
        <p v-if="description" class="mt-1 text-sm leading-6 text-ink-muted">{{ description }}</p>
      </div>
      <div v-if="$slots.actions" class="flex flex-wrap items-center gap-2">
        <slot name="actions" />
      </div>
    </header>
    <div class="min-w-0"><slot /></div>
  </section>
</template>

<script setup lang="ts">
import { useId } from 'vue'

defineProps<{ title: string; description?: string }>()
const headingId = `content-section-${useId()}`
</script>

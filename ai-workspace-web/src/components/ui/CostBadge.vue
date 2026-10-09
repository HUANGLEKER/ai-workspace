<template>
  <span class="inline-flex items-center rounded-full bg-surface px-2 py-1 text-xs text-ink-muted">
    {{ formatCost(cost, totalTokens, currency) }}
  </span>
</template>

<script setup lang="ts">
import { formatCost } from './display'

withDefaults(defineProps<{ cost?: number | null; totalTokens?: number | null; currency?: string }>(), {
  cost: 0,
  currency: 'USD'
})
</script>

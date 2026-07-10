<template>
  <span class="font-mono text-xs text-ink-muted" :title="value || undefined">{{ value || '-' }}</span>
</template>

<script setup lang="ts">
defineProps<{ value?: string }>()
</script>

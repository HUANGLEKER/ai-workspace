<template>
  <pre class="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-xl bg-canvas p-3 text-xs leading-relaxed text-ink">{{ formatted }}</pre>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { formatJson } from './display'

const props = defineProps<{ value?: unknown }>()
const formatted = computed(() => formatJson(props.value ?? ''))
</script>

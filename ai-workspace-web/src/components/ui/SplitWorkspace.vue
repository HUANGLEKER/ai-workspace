<template>
  <div class="grid min-w-0 grid-cols-1 gap-5 md:grid-cols-[minmax(0,1fr)_auto]">
    <div class="min-w-0"><slot name="main" /></div>
    <aside
      :hidden="!asideOpen"
      :aria-hidden="!asideOpen"
      :inert="!asideOpen"
      class="min-w-0 border-border md:border-l md:pl-5"
      :class="asideWidthClass"
    >
      <slot name="aside" />
    </aside>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'

const props = withDefaults(defineProps<{ asideOpen?: boolean; asideWidth?: 'sm' | 'md' | 'lg' }>(), {
  asideOpen: true,
  asideWidth: 'md'
})

const asideWidthClass = computed(() => ({
  sm: 'w-full md:w-64',
  md: 'w-full md:w-80',
  lg: 'w-full md:w-96'
})[props.asideWidth])
</script>

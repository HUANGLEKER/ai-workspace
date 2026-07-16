<template>
  <div
    v-if="spacer"
    data-mobile-action-spacer
    class="min-h-20 md:hidden"
    :style="spacerHeight ? { height: `${spacerHeight}px` } : undefined"
    aria-hidden="true"
  />
  <div
    ref="barElement"
    role="toolbar"
    :aria-label="ariaLabel"
    class="fixed inset-x-0 bottom-0 z-40 flex flex-wrap items-center justify-end gap-2 border-t border-border bg-surface/95 px-4 pt-3 shadow-lg backdrop-blur md:hidden"
    style="padding-bottom: calc(0.75rem + env(safe-area-inset-bottom))"
  >
    <slot />
  </div>
</template>

<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue'

withDefaults(defineProps<{ ariaLabel?: string; spacer?: boolean }>(), {
  ariaLabel: '页面操作',
  spacer: true
})

const barElement = ref<HTMLElement>()
const spacerHeight = ref(0)
let resizeObserver: ResizeObserver | undefined

function syncSpacerHeight() {
  const height = barElement.value?.offsetHeight ?? 0
  if (height > 0) spacerHeight.value = height
}

onMounted(async () => {
  await nextTick()
  syncSpacerHeight()
  if (typeof ResizeObserver !== 'undefined' && barElement.value) {
    resizeObserver = new ResizeObserver(syncSpacerHeight)
    resizeObserver.observe(barElement.value)
  }
})

onBeforeUnmount(() => resizeObserver?.disconnect())
</script>

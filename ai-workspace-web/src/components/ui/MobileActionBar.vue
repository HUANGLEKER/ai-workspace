<template>
  <div v-if="spacer" data-mobile-action-spacer class="h-20 md:hidden" aria-hidden="true" />
  <div
    role="toolbar"
    :aria-label="ariaLabel"
    class="fixed inset-x-0 bottom-0 z-40 flex flex-wrap items-center justify-end gap-2 border-t border-border bg-surface/95 px-4 pt-3 shadow-lg backdrop-blur md:hidden"
    style="padding-bottom: calc(0.75rem + env(safe-area-inset-bottom))"
  >
    <slot />
  </div>
</template>

<script setup lang="ts">
withDefaults(defineProps<{ ariaLabel?: string; spacer?: boolean }>(), {
  ariaLabel: '页面操作',
  spacer: false
})
</script>

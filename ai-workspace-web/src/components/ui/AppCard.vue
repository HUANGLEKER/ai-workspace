<template>
  <div
    class="rounded-panel border border-line bg-surface-raised shadow-panel transition-[transform,box-shadow,border-color] duration-200 ease-out"
    :class="hover ? 'hover:-translate-y-0.5 hover:shadow-float' : ''"
  >
    <div v-if="title || $slots.header || $slots.extra" class="flex items-center justify-between border-b border-line px-5 py-4">
      <slot name="header">
        <span class="text-sm font-semibold text-zinc-800 dark:text-zinc-100">{{ title }}</span>
      </slot>
      <slot name="extra" />
    </div>
    <div :class="padded ? 'p-5 sm:p-6' : ''">
      <slot />
    </div>
  </div>
</template>

<script setup lang="ts">
withDefaults(defineProps<{ title?: string; hover?: boolean; padded?: boolean }>(), { padded: true })
</script>

<template>
  <div class="mb-4 last:mb-0">
    <label :id="labelId" class="mb-1.5 block text-sm text-zinc-600 dark:text-zinc-400">
      {{ label }}
      <span v-if="required" aria-hidden="true" class="text-red-700 dark:text-red-400">*</span>
    </label>
    <slot />
  </div>
</template>

<script setup lang="ts">
import { provide, useId } from 'vue'
import { formFieldLabelKey } from './form-field'

const labelId = `form-label-${useId()}`
provide(formFieldLabelKey, labelId)
defineProps<{ label: string; required?: boolean }>()
</script>

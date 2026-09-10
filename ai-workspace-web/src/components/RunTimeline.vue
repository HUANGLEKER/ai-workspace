<template>
  <ol v-if="steps.length" class="relative flex flex-col gap-3 border-l border-line pl-4">
    <li v-for="step in steps" :key="step.id" class="relative">
      <span class="absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full" :class="dotClass(step.status)" />
      <div class="flex flex-wrap items-center gap-2 text-xs text-ink-muted">
        <span class="font-medium text-ink">{{ step.label }}</span>
        <span>{{ localizeStatus(step.status) }}</span>
        <span v-if="step.latencyMs != null">{{ step.latencyMs }} ms</span>
      </div>
      <p v-if="step.error" class="mt-1 text-sm text-red-600 dark:text-red-400">{{ step.error }}</p>
      <JsonViewer v-else-if="step.output != null" class="mt-1" :value="step.output" />
    </li>
  </ol>
  <AppEmpty v-else description="暂无执行步骤" />
</template>

<script setup lang="ts">
import { AppEmpty, JsonViewer } from '@/components/ui'
import type { TimelineStep } from '@/components/ui/display'
import { localizeStatus } from '@/locales/zh-CN'

defineProps<{ steps: TimelineStep[] }>()

function dotClass(status: string) {
  if (['SUCCESS', 'SUCCEEDED', 'completed', 'success'].includes(status)) return 'bg-emerald-500'
  if (['FAILED', 'CANCELED', 'CANCELLED', 'UNKNOWN', 'failed'].includes(status)) return 'bg-red-500'
  if (['WAITING', 'PENDING', 'APPROVAL_REQUIRED'].includes(status)) return 'bg-amber-400'
  return 'bg-primary'
}
</script>

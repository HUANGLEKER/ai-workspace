<template>
  <div class="rounded-xl border border-amber-300 bg-amber-50 p-3 dark:border-amber-700 dark:bg-amber-950/30">
    <div class="text-sm font-medium text-ink">{{ approval.nodeId }} 等待审批</div>
    <div class="mt-2 flex gap-2"><AppButton size="sm" variant="primary" @click="$emit('approve')">批准</AppButton><AppButton size="sm" variant="danger-ghost" @click="$emit('reject')">拒绝</AppButton></div>
  </div>
</template>

<script setup lang="ts">
import { AppButton } from '@/components/ui'
import type { WorkflowApproval } from '@/api/workflow'
defineProps<{ approval: WorkflowApproval }>()
defineEmits<{ approve: []; reject: [] }>()
</script>

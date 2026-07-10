<template>
  <PageShell>
    <PageHeader :title="`评测报告 #${route.params.id}`" description="查看实验指标、逐用例输出与基线差异">
      <template #actions><AppButton @click="router.back()">返回</AppButton></template>
    </PageHeader>
    <AppLoading v-if="loading" />
    <template v-else-if="experiment">
      <PageToolbar>
        <AppInput v-model="baselineExperimentId" type="number" class="w-52" placeholder="基线实验 ID" />
        <AppButton variant="primary" @click="compareReport">对比</AppButton>
        <span v-if="compareResult" class="text-sm text-ink-muted">分数差值 {{ compareResult.scoreDelta.toFixed(4) }}，更优实验 #{{ compareResult.betterExperimentId }}</span>
      </PageToolbar>
      <div class="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <EvalMetricCard label="平均得分" :value="parsedSummary?.average_score?.toFixed(2) || '0.00'" />
        <EvalMetricCard label="成功用例" :value="`${parsedSummary?.successful_cases || 0} / ${parsedSummary?.total_cases || 0}`" />
        <EvalMetricCard label="平均延迟" :value="`${parsedSummary?.average_latency_ms?.toFixed(0) || 0} ms`" />
        <EvalMetricCard label="总 Token" :value="parsedSummary?.total_tokens || 0" />
      </div>
      <AppCard title="详细结果">
        <AppTable :columns="columns" :data="results">
          <template #cell-score="{ row }">{{ row.score?.toFixed(2) || '0.00' }}</template>
          <template #cell-output="{ row }"><JsonViewer :value="row.output" /></template>
        </AppTable>
      </AppCard>
    </template>
  </PageShell>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { compareEvalExperiments, getEvalExperimentReport, type EvalCompareResult, type EvalExperiment, type EvalResult } from '@/api/eval'
import { AppButton, AppCard, AppInput, AppLoading, AppTable, EvalMetricCard, JsonViewer, PageHeader, PageShell, PageToolbar, type TableColumn } from '@/components/ui'

const route = useRoute()
const router = useRouter()
const loading = ref(false)
const experiment = ref<EvalExperiment | null>(null)
const results = ref<EvalResult[]>([])
const baselineExperimentId = ref('')
const compareResult = ref<EvalCompareResult | null>(null)
const columns: TableColumn[] = [{ key: 'caseId', label: '用例 ID', width: '120px' }, { key: 'score', label: '得分', width: '100px' }, { key: 'output', label: '输出' }, { key: 'latencyMs', label: '延迟(ms)', width: '120px' }]
const parsedSummary = computed<Record<string, number> | null>(() => {
  if (!experiment.value?.summary) return null
  try { return JSON.parse(experiment.value.summary) } catch { return null }
})
async function loadReport() {
  const id = Number(route.params.id); if (!id) return
  loading.value = true
  try { const report = await getEvalExperimentReport(id); experiment.value = report.experiment; results.value = report.results } finally { loading.value = false }
}
async function compareReport() {
  const id = Number(route.params.id)
  const baselineId = Number(baselineExperimentId.value)
  if (id && baselineId > 0) compareResult.value = await compareEvalExperiments(id, baselineId)
}
onMounted(loadReport)
</script>

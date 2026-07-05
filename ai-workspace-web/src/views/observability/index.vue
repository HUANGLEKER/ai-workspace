<template>
  <div class="pb-6">
    <div class="mb-4 flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
      <div>
        <h2 class="text-lg font-semibold text-zinc-800 dark:text-zinc-100">调用观测</h2>
        <p class="mt-1 text-sm text-zinc-500 dark:text-zinc-400">LLM 调用、Token、延迟与成本估算</p>
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <AppInput v-model="filters.from" type="date" class="w-40" />
        <AppInput v-model="filters.to" type="date" class="w-40" />
        <AppSelect v-model="filters.module" :options="moduleOptions" class="w-36" placeholder="模块" />
        <AppSelect v-model="filters.status" :options="statusOptions" class="w-36" placeholder="状态" />
        <AppButton :icon="RefreshCw" :loading="loading" @click="refresh">刷新</AppButton>
      </div>
    </div>

    <div class="mb-4 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
      <MetricCard label="调用次数" :value="summary.totalCalls" :icon="Activity" />
      <MetricCard label="Token" :value="formatNumber(summary.totalTokens)" :icon="Hash" />
      <MetricCard label="估算成本" :value="formatCost(summary.totalCost)" :icon="CircleDollarSign" />
      <MetricCard label="平均延迟" :value="`${summary.avgLatency.toFixed(0)} ms`" :icon="Timer" />
      <MetricCard label="错误次数" :value="summary.errorCalls" :icon="TriangleAlert" />
    </div>

    <div class="mb-4 grid grid-cols-1 gap-4 xl:grid-cols-2">
      <AppCard title="按模型">
        <div class="space-y-3">
          <div v-for="row in summary.byModel" :key="row.modelName" class="flex items-center justify-between gap-4 text-sm">
            <span class="truncate text-zinc-800 dark:text-zinc-100">{{ row.modelName }}</span>
            <span class="shrink-0 text-zinc-500 dark:text-zinc-400">{{ formatNumber(row.totalTokens) }} tokens · {{ formatCost(row.totalCost) }}</span>
          </div>
          <AppEmpty v-if="!summary.byModel.length" description="暂无模型数据" />
        </div>
      </AppCard>
      <AppCard title="按模块">
        <div class="space-y-3">
          <div v-for="row in summary.byModule" :key="row.module" class="flex items-center justify-between gap-4 text-sm">
            <span class="truncate text-zinc-800 dark:text-zinc-100">{{ row.module }}</span>
            <span class="shrink-0 text-zinc-500 dark:text-zinc-400">{{ row.totalCalls }} 次 · {{ formatCost(row.totalCost) }}</span>
          </div>
          <AppEmpty v-if="!summary.byModule.length" description="暂无模块数据" />
        </div>
      </AppCard>
    </div>

    <AppCard title="调用日志">
      <AppTable :columns="columns" :data="calls" :loading="loading">
        <template #cell-status="{ row }">
          <AppTag :variant="row.status === 'SUCCESS' ? 'success' : 'danger'">{{ row.status }}</AppTag>
        </template>
        <template #cell-totalTokens="{ row }">
          {{ formatNumber(row.totalTokens) }}
        </template>
        <template #cell-cost="{ row }">
          {{ formatCost(row.cost, row.currency) }}
        </template>
        <template #cell-createTime="{ row }">
          {{ formatTime(row.createTime) }}
        </template>
      </AppTable>
      <AppPagination
        v-model:page="page"
        v-model:size="size"
        :total="total"
        class="mt-4"
        @change="loadCalls"
      />
    </AppCard>
  </div>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import { Activity, CircleDollarSign, Hash, RefreshCw, Timer, TriangleAlert } from 'lucide-vue-next'
import {
  getCostSummary,
  pageLLMCallLogs,
  type CostSummary,
  type LLMCallLog
} from '@/api/observability'
import {
  AppButton,
  AppCard,
  AppEmpty,
  AppInput,
  AppPagination,
  AppSelect,
  AppTable,
  AppTag,
  MetricCard,
  type TableColumn
} from '@/components/ui'

const today = new Date().toISOString().slice(0, 10)
const filters = reactive({ from: today, to: today, module: 'all', status: 'all' })
const loading = ref(false)
const calls = ref<LLMCallLog[]>([])
const total = ref(0)
const page = ref(1)
const size = ref(10)
const summary = ref<CostSummary>({
  totalCalls: 0,
  errorCalls: 0,
  totalTokens: 0,
  totalCost: 0,
  avgLatency: 0,
  byDate: [],
  byModel: [],
  byModule: []
})

const moduleOptions = [
  { label: '全部模块', value: 'all' },
  { label: 'Chat', value: 'chat' },
  { label: 'RAG', value: 'rag' },
  { label: 'Agent', value: 'agent' },
  { label: 'Workflow', value: 'workflow' }
]

const statusOptions = [
  { label: '全部状态', value: 'all' },
  { label: 'SUCCESS', value: 'SUCCESS' },
  { label: 'FAILED', value: 'FAILED' }
]

const columns: TableColumn[] = [
  { key: 'module', label: '模块', width: '100px' },
  { key: 'modelName', label: '模型', width: '180px' },
  { key: 'status', label: '状态', width: '110px', align: 'center' },
  { key: 'totalTokens', label: 'Token', width: '110px', align: 'right' },
  { key: 'latencyMs', label: '延迟(ms)', width: '110px', align: 'right' },
  { key: 'cost', label: '成本', width: '120px', align: 'right' },
  { key: 'traceId', label: 'Trace', width: '180px' },
  { key: 'createTime', label: '时间', width: '180px' }
]

const refresh = async () => {
  loading.value = true
  try {
    page.value = 1
    await Promise.all([loadSummary(), loadCalls()])
  } finally {
    loading.value = false
  }
}

const loadSummary = async () => {
  summary.value = await getCostSummary({ from: filters.from, to: filters.to })
}

const loadCalls = async () => {
  const data = await pageLLMCallLogs({
    page: page.value,
    size: size.value,
    from: filters.from,
    to: filters.to,
    module: filters.module === 'all' ? undefined : filters.module,
    status: filters.status === 'all' ? undefined : filters.status
  })
  calls.value = data.records
  total.value = data.total
}

const formatNumber = (value: number) => new Intl.NumberFormat('zh-CN').format(value || 0)
const formatCost = (value: number, currency = 'USD') => `${currency} ${(value || 0).toFixed(6)}`
const formatTime = (value?: string) => value ? new Date(value).toLocaleString('zh-CN') : '-'

onMounted(refresh)
</script>

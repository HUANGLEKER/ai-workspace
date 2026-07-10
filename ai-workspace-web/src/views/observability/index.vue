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
        <AppButton v-if="isAdmin" variant="secondary" :icon="Plus" @click="openPriceDialog()">新增价格</AppButton>
        <AppButton :icon="RefreshCw" :loading="loading" @click="refresh">刷新</AppButton>
      </div>
    </div>

    <div class="mb-4 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
      <MetricCard label="调用次数" :value="summary.totalCalls" :icon="Activity" />
      <MetricCard label="Token" :value="formatNumber(summary.totalTokens)" :icon="Hash" />
      <MetricCard label="估算成本" :value="formatCost(summary.totalCost)" :icon="CircleDollarSign" />
      <MetricCard label="平均延迟" :value="`${summary.avgLatency.toFixed(0)} ms`" :icon="Timer" />
      <MetricCard label="错误率" :value="formatPercent(summary.errorRate)" :icon="TriangleAlert" />
    </div>

    <div class="mb-4 grid grid-cols-1 gap-4 xl:grid-cols-2">
      <AppCard title="模型排名">
        <div class="space-y-3">
          <div v-for="row in modelRanking" :key="row.modelName" class="flex items-center justify-between gap-4 text-sm">
            <span class="truncate text-zinc-800 dark:text-zinc-100">{{ row.modelName }}</span>
            <span class="shrink-0 text-zinc-500 dark:text-zinc-400">{{ formatCost(row.totalCost) }} · {{ formatPercent(row.errorRate) }}</span>
          </div>
          <AppEmpty v-if="!modelRanking.length" description="暂无模型数据" />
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

    <AppCard title="模型价格" class="mb-4">
      <AppTable :columns="priceColumns" :data="prices" :loading="priceLoading">
        <template #cell-inputPricePer1k="{ row }">
          {{ formatPrice(row.inputPricePer1k, row.currency) }}
        </template>
        <template #cell-outputPricePer1k="{ row }">
          {{ formatPrice(row.outputPricePer1k, row.currency) }}
        </template>
        <template #cell-actions="{ row }">
          <AppButton
            v-if="isAdmin"
            size="sm"
            variant="ghost"
            :icon="Pencil"
            @click="openPriceDialog(row)"
          >
            编辑
          </AppButton>
        </template>
      </AppTable>
    </AppCard>

    <AppCard title="调用日志">
      <AppTable :columns="columns" :data="calls" :loading="loading">
        <template #cell-status="{ row }">
          <AppTag :variant="row.status === 'SUCCESS' ? 'success' : 'danger'">{{ row.status }}</AppTag>
        </template>
        <template #cell-totalTokens="{ row }">
          {{ formatNumber(row.totalTokens) }}
        </template>
        <template #cell-cost="{ row }">
          <CostBadge :cost="row.cost" :currency="row.currency" :total-tokens="row.totalTokens" />
        </template>
        <template #cell-traceId="{ row }">
          <TraceLink :value="row.traceId || row.requestId" />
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

    <AppCard title="审计日志" class="mt-4">
      <AppTable :columns="auditColumns" :data="auditLogs" :loading="auditLoading">
        <template #cell-resource="{ row }">
          {{ row.resourceType }}{{ row.resourceId ? ` #${row.resourceId}` : '' }}
        </template>
        <template #cell-detail="{ row }">
          <span class="line-clamp-1 break-all text-xs text-zinc-500 dark:text-zinc-400">{{ row.detail || '-' }}</span>
        </template>
        <template #cell-createTime="{ row }">
          {{ formatTime(row.createTime) }}
        </template>
      </AppTable>
      <AppPagination
        v-model:page="auditPage"
        v-model:size="auditSize"
        :total="auditTotal"
        class="mt-4"
        @change="loadAuditLogs"
      />
    </AppCard>

    <AppDialog v-model="priceDialogVisible" :title="editingPrice ? '编辑模型价格' : '新增模型价格'" width="520px" @close="resetPriceForm">
      <div class="space-y-4">
        <AppFormItem label="供应商">
          <AppInput v-model="priceForm.provider" placeholder="OpenAI" />
        </AppFormItem>
        <AppFormItem label="模型">
          <AppInput v-model="priceForm.modelName" placeholder="gpt-4.1-mini" />
        </AppFormItem>
        <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <AppFormItem label="输入单价 / 1K">
            <AppInput v-model="priceForm.inputPricePer1k" type="number" />
          </AppFormItem>
          <AppFormItem label="输出单价 / 1K">
            <AppInput v-model="priceForm.outputPricePer1k" type="number" />
          </AppFormItem>
        </div>
        <AppFormItem label="币种">
          <AppInput v-model="priceForm.currency" placeholder="USD" />
        </AppFormItem>
      </div>
      <template #footer>
        <AppButton @click="priceDialogVisible = false">取消</AppButton>
        <AppButton variant="primary" :icon="Save" :loading="savingPrice" @click="submitPrice">保存</AppButton>
      </template>
    </AppDialog>
  </div>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import { Activity, CircleDollarSign, Hash, Pencil, Plus, RefreshCw, Save, Timer, TriangleAlert } from 'lucide-vue-next'
import { storeToRefs } from 'pinia'
import {
  getCostSummary,
  getModelRanking,
  listModelPrices,
  pageAuditLogs,
  pageLLMCallLogs,
  saveModelPrice,
  type AuditLog,
  type CostSummary,
  type CostSummaryBucket,
  type LLMCallLog,
  type ModelPrice
} from '@/api/observability'
import { useAuthStore } from '@/stores/auth'
import {
  AppButton,
  AppCard,
  AppDialog,
  AppEmpty,
  AppFormItem,
  AppInput,
  AppPagination,
  AppSelect,
  AppTable,
  AppTag,
  CostBadge,
  MetricCard,
  TraceLink,
  toast,
  type TableColumn
} from '@/components/ui'

const { isAdmin } = storeToRefs(useAuthStore())
const today = new Date().toISOString().slice(0, 10)
const filters = reactive({ from: today, to: today, module: 'all', status: 'all' })
const loading = ref(false)
const priceLoading = ref(false)
const savingPrice = ref(false)
const calls = ref<LLMCallLog[]>([])
const auditLogs = ref<AuditLog[]>([])
const modelRanking = ref<CostSummaryBucket[]>([])
const prices = ref<ModelPrice[]>([])
const total = ref(0)
const page = ref(1)
const size = ref(10)
const auditTotal = ref(0)
const auditPage = ref(1)
const auditSize = ref(10)
const auditLoading = ref(false)
const priceDialogVisible = ref(false)
const editingPrice = ref<ModelPrice | null>(null)
const priceForm = reactive({
  provider: '',
  modelName: '',
  inputPricePer1k: '0',
  outputPricePer1k: '0',
  currency: 'USD'
})
const summary = ref<CostSummary>({
  totalCalls: 0,
  errorCalls: 0,
  totalTokens: 0,
  totalCost: 0,
  avgLatency: 0,
  errorRate: 0,
  successRate: 0,
  byDate: [],
  byModel: [],
  byModule: []
})

const moduleOptions = [
  { label: '全部模块', value: 'all' },
  { label: 'Chat', value: 'chat' },
  { label: 'RAG', value: 'rag' },
  { label: 'Agent', value: 'agent' },
  { label: 'Agent Team', value: 'agent_team' },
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

const priceColumns: TableColumn[] = [
  { key: 'provider', label: '供应商', width: '140px' },
  { key: 'modelName', label: '模型', width: '220px' },
  { key: 'inputPricePer1k', label: '输入 / 1K', width: '130px', align: 'right' },
  { key: 'outputPricePer1k', label: '输出 / 1K', width: '130px', align: 'right' },
  { key: 'currency', label: '币种', width: '90px', align: 'center' },
  { key: 'actions', label: '操作', width: '100px', align: 'center' }
]

const auditColumns: TableColumn[] = [
  { key: 'action', label: '操作', width: '150px' },
  { key: 'resource', label: '资源', width: '150px' },
  { key: 'ip', label: 'IP', width: '130px' },
  { key: 'requestId', label: 'Request', width: '160px' },
  { key: 'detail', label: '详情', width: '260px' },
  { key: 'createTime', label: '时间', width: '180px' }
]

const refresh = async () => {
  loading.value = true
  try {
    page.value = 1
    auditPage.value = 1
    await Promise.all([loadSummary(), loadModelRanking(), loadCalls(), loadAuditLogs(), loadPrices()])
  } finally {
    loading.value = false
  }
}

const loadSummary = async () => {
  summary.value = await getCostSummary({ from: filters.from, to: filters.to })
}

const loadModelRanking = async () => {
  modelRanking.value = await getModelRanking({ from: filters.from, to: filters.to })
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

const loadAuditLogs = async () => {
  auditLoading.value = true
  try {
    const data = await pageAuditLogs({
      page: auditPage.value,
      size: auditSize.value,
      from: filters.from,
      to: filters.to
    })
    auditLogs.value = data.records
    auditTotal.value = data.total
  } finally {
    auditLoading.value = false
  }
}

const loadPrices = async () => {
  priceLoading.value = true
  try {
    prices.value = await listModelPrices()
  } finally {
    priceLoading.value = false
  }
}

const resetPriceForm = () => {
  editingPrice.value = null
  priceForm.provider = ''
  priceForm.modelName = ''
  priceForm.inputPricePer1k = '0'
  priceForm.outputPricePer1k = '0'
  priceForm.currency = 'USD'
}

const openPriceDialog = (row?: ModelPrice) => {
  resetPriceForm()
  if (row) {
    editingPrice.value = row
    priceForm.provider = row.provider
    priceForm.modelName = row.modelName
    priceForm.inputPricePer1k = String(row.inputPricePer1k)
    priceForm.outputPricePer1k = String(row.outputPricePer1k)
    priceForm.currency = row.currency
  }
  priceDialogVisible.value = true
}

const submitPrice = async () => {
  savingPrice.value = true
  try {
    await saveModelPrice({
      provider: priceForm.provider.trim(),
      modelName: priceForm.modelName.trim(),
      inputPricePer1k: Number(priceForm.inputPricePer1k || 0),
      outputPricePer1k: Number(priceForm.outputPricePer1k || 0),
      currency: priceForm.currency?.trim() || 'USD'
    })
    toast.success('模型价格已保存')
    priceDialogVisible.value = false
    await Promise.all([loadPrices(), loadSummary()])
  } finally {
    savingPrice.value = false
  }
}

const formatNumber = (value: number) => new Intl.NumberFormat('zh-CN').format(value || 0)
const formatCost = (value: number, currency = 'USD') => `${currency} ${(value || 0).toFixed(6)}`
const formatPrice = (value: number, currency = 'USD') => `${currency} ${(value || 0).toFixed(8)}`
const formatPercent = (value: number) => `${((value || 0) * 100).toFixed(2)}%`
const formatTime = (value?: string) => value ? new Date(value).toLocaleString('zh-CN') : '-'

onMounted(refresh)
</script>

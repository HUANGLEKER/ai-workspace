<template>
  <PageShell>
    <PageHeader title="扩展中心" description="统一管理工具、Plugin、MCP 服务与 Webhook。"><template #actions><AppButton variant="primary" :icon="Plus" @click="openDialog">新建端点</AppButton></template></PageHeader>
    <AppTabs model-value="webhook" :tabs="extensionTabs" @change="navigateExtension" />
    <PageToolbar>
      <AppSearch v-model="keyword" placeholder="搜索 Webhook 名称、路径或事件" class="!w-72 max-w-72" />
      <AppSelect v-model="statusFilter" :options="statusOptions" />
    </PageToolbar>

    <ContentSection title="Webhook 端点" description="Secret 仅在创建时提交，不在列表或事件中展示。">
      <div v-if="endpointRequest.error.value" class="mb-3 rounded-panel border border-danger/30 bg-danger/5 p-3 text-sm text-danger">{{ endpointRequest.error.value }} <AppButton size="sm" variant="ghost" @click="load">重试</AppButton></div>
      <AppTable :columns="endpointColumns" :data="filteredEndpoints" :loading="loading" :empty-text="endpoints.length ? '没有匹配的 Webhook 端点' : '还没有 Webhook 端点'">
        <template #cell-status="{ row }">
          <AppTag :variant="row.status === 1 ? 'success' : 'info'">{{ row.status === 1 ? '启用' : '禁用' }}</AppTag>
        </template>
        <template #cell-trigger="{ row }">
          <code class="text-xs text-zinc-500">/api/webhook/trigger/{{ row.path }}</code>
        </template>
        <template #cell-actions="{ row }">
          <AppButton size="sm" variant="danger-ghost" :icon="Trash2" @click="handleDelete(row.id!)">删除</AppButton>
        </template>
      </AppTable>
    </ContentSection>

    <ContentSection title="触发事件" description="事件按服务端分页展示，载荷会在进入 UI 前移除敏感字段。">
      <PageToolbar>
        <AppSearch v-model="eventKeyword" placeholder="筛选当前页事件类型或状态" class="!w-72 max-w-72" />
        <span class="text-xs text-muted">仅筛选当前页</span>
      </PageToolbar>
      <div v-if="eventRequest.error.value" class="mb-3 rounded-panel border border-danger/30 bg-danger/5 p-3 text-sm text-danger">{{ eventRequest.error.value }} <AppButton size="sm" variant="ghost" @click="loadEvents">重试</AppButton></div>
      <AppTable :columns="eventColumns" :data="filteredEvents" :loading="eventsLoading" :empty-text="events.length ? '当前页没有匹配的事件' : '暂无触发事件'">
        <template #cell-status="{ row }">
          <AppTag :variant="row.status === 'SUCCESS' ? 'success' : row.status === 'FAILED' ? 'danger' : 'info'">{{ localizeStatus(row.status) }}</AppTag>
        </template>
      </AppTable>
      <AppPagination v-if="eventTotal > eventPage.size" v-model:page="eventPage.page" v-model:size="eventPage.size" :total="eventTotal" class="mt-4" @change="loadEvents" />
    </ContentSection>

    <AppDialog v-model="dialogVisible" title="新建 Webhook 端点" width="560px">
      <AppFormItem label="名称" required>
        <AppInput v-model="form.name" placeholder="GitHub Push" />
      </AppFormItem>
      <AppFormItem label="Path" required>
        <AppInput v-model="form.path" placeholder="github-push" />
      </AppFormItem>
      <AppFormItem label="事件类型" required>
        <AppInput v-model="form.eventType" placeholder="github.push" />
      </AppFormItem>
      <AppFormItem label="Secret" required>
        <AppInput v-model="form.secret" type="password" autocomplete="new-password" placeholder="用于 HMAC-SHA256 签名" />
      </AppFormItem>
      <AppFormItem label="Workflow ID" required>
        <AppInput :model-value="String(form.targetId || '')" type="number" placeholder="要触发的工作流 ID" @update:model-value="form.targetId = Number($event || 0)" />
      </AppFormItem>
      <template #footer>
        <AppButton @click="dialogVisible = false">取消</AppButton>
        <AppButton variant="primary" :loading="submitting" @click="handleSubmit">创建</AppButton>
      </template>
    </AppDialog>
  </PageShell>
</template>

<script setup lang="ts">
import { localizeStatus } from '@/locales/zh-CN'
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { Plus, Trash2 } from 'lucide-vue-next'
import { addWebhookEndpoint, deleteWebhookEndpoint, getWebhookEvents, listWebhookEndpoints, type WebhookEndpoint, type WebhookEndpointInput, type WebhookEvent } from '@/api/webhook'
import {
  AppButton, AppDialog, AppFormItem, AppInput, AppTable, AppTag, AppPagination, PageShell, PageHeader, AppTabs, ContentSection, PageToolbar, AppSearch, AppSelect,
  confirm, toast, type TableColumn
} from '@/components/ui'
import { createLatestRequest, createMutationGuard, sanitizeWebhookEvent, toWebhookPayload } from '@/views/extensions/workspace'

const router = useRouter()
const endpointRequest = createLatestRequest<WebhookEndpoint[]>()
const eventRequest = createLatestRequest<{ records: WebhookEvent[]; total: number }>()
const mutations = createMutationGuard()
const loading = endpointRequest.loading
const eventsLoading = eventRequest.loading
const extensionTabs = [{ name: 'tools', label: '工具' }, { name: 'plugins', label: 'Plugin 插件' }, { name: 'mcp', label: 'MCP 服务' }, { name: 'webhook', label: 'Webhook 回调' }]
const extensionRoutes: Record<string, string> = { tools: '/tool', plugins: '/plugin', mcp: '/mcp', webhook: '/webhook' }
const navigateExtension = (name: string) => router.push(extensionRoutes[name]!)
const submitting = ref(false)
const dialogVisible = ref(false)
const endpoints = ref<WebhookEndpoint[]>([])
const events = ref<WebhookEvent[]>([])
const keyword = ref('')
const statusFilter = ref('all')
const eventKeyword = ref('')
const statusOptions = [{ label: '全部状态', value: 'all' }, { label: '启用', value: '1' }, { label: '禁用', value: '0' }]
const filteredEndpoints = computed(() => {
  const query = keyword.value.trim().toLowerCase()
  return endpoints.value.filter(endpoint => (statusFilter.value === 'all' || String(endpoint.status) === statusFilter.value)
    && (!query || [endpoint.name, endpoint.path, endpoint.eventType].some(value => value?.toLowerCase().includes(query))))
})
const filteredEvents = computed(() => {
  const query = eventKeyword.value.trim().toLowerCase()
  return events.value.filter(event => !query || [event.eventType, event.status].some(value => value?.toLowerCase().includes(query)))
})
const eventPage = reactive({ page: 1, size: 20 })
const eventTotal = ref(0)
const form = reactive<WebhookEndpointInput>({ name: '', path: '', eventType: '', secret: '', targetType: 'workflow', targetId: 0, status: 1 })

const endpointColumns: TableColumn[] = [
  { key: 'name', label: '名称', width: '160px' },
  { key: 'eventType', label: '事件类型', width: '160px' },
  { key: 'trigger', label: '触发地址' },
  { key: 'targetId', label: 'Workflow ID', width: '120px', align: 'center' },
  { key: 'status', label: '状态', width: '90px', align: 'center' },
  { key: 'actions', label: '操作', width: '100px', align: 'center' }
]

const eventColumns: TableColumn[] = [
  { key: 'id', label: 'ID', width: '70px', align: 'center' },
  { key: 'eventType', label: '事件类型', width: '160px' },
  { key: 'status', label: '状态', width: '110px', align: 'center' },
  { key: 'runId', label: 'Run ID', width: '110px', align: 'center' },
  { key: 'errorMsg', label: '错误' },
  { key: 'createTime', label: '时间', width: '180px' }
]

onMounted(() => {
  load()
  loadEvents()
})
onBeforeUnmount(() => { endpointRequest.invalidate(); eventRequest.invalidate(); mutations.invalidate() })

async function load() {
  await endpointRequest.run(listWebhookEndpoints, value => { endpoints.value = value })
}

async function loadEvents() {
  await eventRequest.run(() => getWebhookEvents({ page: eventPage.page, size: eventPage.size }), value => {
    events.value = value.records.map(sanitizeWebhookEvent)
    eventTotal.value = value.total
  })
}

function openDialog() {
  Object.assign(form, { name: '', path: '', eventType: '', secret: '', targetType: 'workflow', targetId: 0, status: 1 })
  dialogVisible.value = true
}

async function handleSubmit() {
  if (!form.name || !form.path || !form.eventType || !form.secret || !form.targetId) {
    toast.warning('请填写完整端点信息')
    return
  }
  await mutations.run('webhook:create', async (ticket) => {
    submitting.value = true
    try {
    await addWebhookEndpoint(toWebhookPayload(form))
    if (!ticket.isActive()) return
    toast.success('创建成功')
    dialogVisible.value = false
    load()
    } catch (error) { if (ticket.isActive()) toast.error(error instanceof Error ? error.message : '创建失败') } finally { if (ticket.isActive()) submitting.value = false }
  })
}

async function handleDelete(id: number) {
  await mutations.run(`webhook:delete:${id}`, async (ticket) => {
    const ok = await confirm({ title: '删除确认', message: '确定删除该 Webhook 端点吗？', confirmText: '确定删除', danger: true })
    if (!ok || !ticket.isActive()) return
    try { await deleteWebhookEndpoint(id); if (!ticket.isActive()) return; toast.success('删除成功'); await load() } catch (error) { if (ticket.isActive()) toast.error(error instanceof Error ? error.message : '删除失败') }
  })
}
</script>

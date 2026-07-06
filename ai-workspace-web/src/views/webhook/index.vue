<template>
  <div class="pb-6">
    <div class="mb-4 flex items-start justify-between gap-4">
      <h2 class="text-lg font-semibold text-zinc-800 dark:text-zinc-100">Webhook</h2>
      <AppButton variant="primary" :icon="Plus" @click="openDialog">新建端点</AppButton>
    </div>

    <AppCard class="mb-4">
      <AppTable :columns="endpointColumns" :data="endpoints" :loading="loading" empty-text="还没有 Webhook 端点">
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
    </AppCard>

    <AppCard>
      <AppTable :columns="eventColumns" :data="events" :loading="eventsLoading" empty-text="暂无触发事件">
        <template #cell-status="{ row }">
          <AppTag :variant="row.status === 'SUCCESS' ? 'success' : row.status === 'FAILED' ? 'danger' : 'info'">{{ row.status }}</AppTag>
        </template>
      </AppTable>
    </AppCard>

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
        <AppInput v-model="form.secret" placeholder="用于 HMAC-SHA256 签名" />
      </AppFormItem>
      <AppFormItem label="Workflow ID" required>
        <AppInput :model-value="String(form.targetId || '')" type="number" placeholder="要触发的工作流 ID" @update:model-value="form.targetId = Number($event || 0)" />
      </AppFormItem>
      <template #footer>
        <AppButton @click="dialogVisible = false">取消</AppButton>
        <AppButton variant="primary" :loading="submitting" @click="handleSubmit">创建</AppButton>
      </template>
    </AppDialog>
  </div>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import { Plus, Trash2 } from 'lucide-vue-next'
import { addWebhookEndpoint, deleteWebhookEndpoint, getWebhookEvents, listWebhookEndpoints, type WebhookEndpoint, type WebhookEvent } from '@/api/webhook'
import {
  AppButton, AppCard, AppDialog, AppFormItem, AppInput, AppTable, AppTag,
  confirm, toast, type TableColumn
} from '@/components/ui'

const loading = ref(false)
const eventsLoading = ref(false)
const submitting = ref(false)
const dialogVisible = ref(false)
const endpoints = ref<WebhookEndpoint[]>([])
const events = ref<WebhookEvent[]>([])
const form = reactive<WebhookEndpoint>({ name: '', path: '', eventType: '', secret: '', targetType: 'workflow', targetId: 0, status: 1 })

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

async function load() {
  loading.value = true
  try { endpoints.value = await listWebhookEndpoints() } catch { endpoints.value = [] } finally { loading.value = false }
}

async function loadEvents() {
  eventsLoading.value = true
  try {
    const page = await getWebhookEvents({ page: 1, size: 20 })
    events.value = page.records
  } catch { events.value = [] } finally { eventsLoading.value = false }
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
  submitting.value = true
  try {
    await addWebhookEndpoint({ ...form })
    toast.success('创建成功')
    dialogVisible.value = false
    load()
  } catch { } finally { submitting.value = false }
}

async function handleDelete(id: number) {
  const ok = await confirm({ title: '删除确认', message: '确定删除该 Webhook 端点吗？', confirmText: '确定删除', danger: true })
  if (!ok) return
  try { await deleteWebhookEndpoint(id); toast.success('删除成功'); load() } catch { }
}
</script>

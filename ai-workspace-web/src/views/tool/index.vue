<template>
  <PageShell>
    <PageHeader title="扩展中心" description="统一管理工具、Plugin、MCP 服务与 Webhook。">
      <template #actions><AppButton variant="primary" :icon="Plus" @click="openDialog()">新建工具</AppButton></template>
    </PageHeader>
    <AppTabs model-value="tools" :tabs="extensionTabs" @change="navigateExtension" />
    <PageToolbar>
      <AppSearch v-model="keyword" placeholder="搜索工具名称、描述或地址" class="!w-72 max-w-72" />
      <AppSelect v-model="typeFilter" :options="typeOptions" />
    </PageToolbar>

    <ContentSection title="工具" description="为 Agent 提供 HTTP 与内置能力。">
      <div v-if="requestState.error.value" class="mb-3 rounded-panel border border-danger/30 bg-danger/5 p-3 text-sm text-danger">{{ requestState.error.value }} <AppButton size="sm" variant="ghost" @click="load">重试</AppButton></div>
      <AppTable :columns="columns" :data="filteredTools" :loading="loading" :empty-text="tools.length ? '没有匹配的工具' : '还没有工具，点击右上角新建'">
        <template #cell-toolType="{ row }">
          <AppTag :variant="row.toolType === 'http' ? 'info' : 'success'">{{ row.toolType }}</AppTag>
        </template>
        <template #cell-enabled="{ row }">
          <AppTag :variant="row.enabled === 1 ? 'success' : 'info'">{{ row.enabled === 1 ? '启用' : '禁用' }}</AppTag>
        </template>
        <template #cell-actions="{ row }">
          <div class="flex justify-center gap-1">
            <AppButton size="sm" variant="ghost" :icon="Pencil" @click="openDialog(row)">编辑</AppButton>
            <AppButton size="sm" variant="danger-ghost" :icon="Trash2" @click="handleDelete(row.id!)">删除</AppButton>
          </div>
        </template>
      </AppTable>
    </ContentSection>

    <AppDialog v-model="dialogVisible" :title="editing ? '编辑工具' : '新建工具'" width="560px" @close="resetForm">
      <AppFormItem label="名称" required>
        <AppInput v-model="form.name" placeholder="工具唯一名称，供 Agent 引用" />
      </AppFormItem>
      <AppFormItem label="类型">
        <AppRadioGroup v-model="form.toolType" :options="[{ label: 'HTTP', value: 'http' }, { label: '内置', value: 'builtin' }]" />
      </AppFormItem>
      <AppFormItem label="描述">
        <AppInput v-model="form.description" placeholder="工具用途说明" />
      </AppFormItem>
      <AppFormItem v-if="form.toolType === 'http'" label="调用地址">
        <AppInput v-model="form.endpoint" placeholder="https://..." />
      </AppFormItem>
      <AppFormItem label="参数Schema">
        <AppTextarea v-model="form.config" :rows="4" placeholder="可选：JSON 参数定义" />
      </AppFormItem>
      <AppFormItem label="状态">
        <AppRadioGroup v-model="form.enabled" numeric :options="[{ label: '启用', value: 1 }, { label: '禁用', value: 0 }]" />
      </AppFormItem>
      <template #footer>
        <AppButton @click="dialogVisible = false">取消</AppButton>
        <AppButton variant="primary" :loading="submitting" @click="handleSubmit">
          {{ editing ? '保存修改' : '确认创建' }}
        </AppButton>
      </template>
    </AppDialog>
  </PageShell>
</template>

<script setup lang="ts">
/**
 * 工具中心页：工具 CRUD（http/builtin 两种类型）。
 * config 字段为 JSON：{method, params:[{name,type,description,required}], headers}，
 * http 工具在 Agent 运行时通过 httpx 按该 Schema 调用。
 */
import { ref, reactive, computed, onBeforeUnmount, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import { Plus, Pencil, Trash2 } from 'lucide-vue-next'
import { listTools, addTool, updateTool, deleteTool, type Tool } from '@/api/tool'
import {
  AppButton, AppTable, AppTag, AppDialog, AppFormItem, AppInput, AppTextarea, PageShell, PageHeader, AppTabs, ContentSection, PageToolbar, AppSearch, AppSelect,
  AppRadioGroup, toast, confirm, type TableColumn
} from '@/components/ui'
import { createLatestRequest, createMutationGuard, toToolPayload } from '@/views/extensions/workspace'

const router = useRouter()
const requestState = createLatestRequest<Tool[]>()
const mutations = createMutationGuard()
const loading = requestState.loading
const extensionTabs = [{ name: 'tools', label: '工具' }, { name: 'plugins', label: 'Plugin 插件' }, { name: 'mcp', label: 'MCP 服务' }, { name: 'webhook', label: 'Webhook 回调' }]
const extensionRoutes: Record<string, string> = { tools: '/tool', plugins: '/plugin', mcp: '/mcp', webhook: '/webhook' }
const navigateExtension = (name: string) => router.push(extensionRoutes[name]!)
const submitting = ref(false)
const tools = ref<Tool[]>([])
const keyword = ref('')
const typeFilter = ref('all')
const typeOptions = [{ label: '全部类型', value: 'all' }, { label: 'HTTP', value: 'http' }, { label: '内置', value: 'builtin' }]
const filteredTools = computed(() => {
  const query = keyword.value.trim().toLowerCase()
  return tools.value.filter(tool => (typeFilter.value === 'all' || tool.toolType === typeFilter.value)
    && (!query || [tool.name, tool.description, tool.endpoint].some(value => value?.toLowerCase().includes(query))))
})
const dialogVisible = ref(false)
const editing = ref<Tool | null>(null)

const columns: TableColumn[] = [
  { key: 'id', label: 'ID', width: '70px', align: 'center' },
  { key: 'name', label: '名称', width: '160px' },
  { key: 'toolType', label: '类型', width: '100px', align: 'center' },
  { key: 'description', label: '描述' },
  { key: 'endpoint', label: '调用地址' },
  { key: 'enabled', label: '状态', width: '90px', align: 'center' },
  { key: 'actions', label: '操作', width: '160px', align: 'center' }
]

const form = reactive<Tool>({ name: '', description: '', toolType: 'http', endpoint: '', config: '', enabled: 1 })

onMounted(load)
onBeforeUnmount(() => { requestState.invalidate(); mutations.invalidate() })

async function load() {
  await requestState.run(listTools, value => { tools.value = value })
}

function openDialog(row?: Tool) {
  editing.value = row || null
  if (row) Object.assign(form, row)
  else Object.assign(form, { name: '', description: '', toolType: 'http', endpoint: '', config: '', enabled: 1 })
  dialogVisible.value = true
}
function resetForm() {
  editing.value = null
}

async function handleSubmit() {
  if (!form.name.trim()) {
    toast.warning('请输入名称')
    return
  }
  await mutations.run('tool:save', async (ticket) => {
    submitting.value = true
    try {
    const payload = toToolPayload({ ...form, id: editing.value?.id })
    if (editing.value) await updateTool(payload)
    else await addTool(payload)
    if (!ticket.isActive()) return
    toast.success(editing.value ? '修改成功' : '创建成功')
    dialogVisible.value = false
    load()
    } catch (error) { if (ticket.isActive()) toast.error(error instanceof Error ? error.message : '保存失败') } finally { if (ticket.isActive()) submitting.value = false }
  })
}

async function handleDelete(id: number) {
  await mutations.run(`tool:delete:${id}`, async (ticket) => {
    const ok = await confirm({ title: '删除确认', message: '确定删除该工具吗？', confirmText: '确定删除', danger: true })
    if (!ok || !ticket.isActive()) return
    try { await deleteTool(id); if (!ticket.isActive()) return; toast.success('删除成功'); await load() } catch (error) { if (ticket.isActive()) toast.error(error instanceof Error ? error.message : '删除失败') }
  })
}
</script>

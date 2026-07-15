<template>
  <PageShell>
    <PageHeader title="扩展中心" description="统一管理工具、Plugin、MCP 服务与 Webhook。"><template #actions><AppButton variant="primary" :icon="Upload" @click="openImport">导入 Manifest</AppButton></template></PageHeader>
    <AppTabs model-value="plugins" :tabs="extensionTabs" @change="navigateExtension" />
    <PageToolbar>
      <AppSearch v-model="keyword" placeholder="搜索 Plugin 名称或描述" class="!w-72 max-w-72" />
      <AppSelect v-model="statusFilter" :options="statusOptions" />
    </PageToolbar>

    <ContentSection title="Plugin" description="导入经过校验的 Manifest 并生成工具。">
      <div v-if="requestState.error.value" class="mb-3 rounded-panel border border-danger/30 bg-danger/5 p-3 text-sm text-danger">{{ requestState.error.value }} <AppButton size="sm" variant="ghost" @click="load">重试</AppButton></div>
      <AppTable :columns="columns" :data="filteredPlugins" :loading="loading" :empty-text="plugins.length ? '没有匹配的 Plugin' : '还没有插件，点击右上角导入 Manifest'">
        <template #cell-status="{ row }">
          <AppTag :variant="row.status === 1 ? 'success' : 'info'">{{ row.status === 1 ? '启用' : '禁用' }}</AppTag>
        </template>
        <template #cell-toolCount="{ row }">
          <AppTag variant="info">{{ row.toolCount || 0 }} 个工具</AppTag>
        </template>
        <template #cell-actions="{ row }">
          <div class="flex justify-center gap-1">
            <AppButton size="sm" variant="danger-ghost" :icon="Trash2" @click="handleDelete(row.id)">删除</AppButton>
          </div>
        </template>
      </AppTable>
    </ContentSection>

    <AppDialog v-model="dialogVisible" title="导入 Plugin Manifest" width="720px">
      <AppFormItem label="Manifest JSON" required>
        <AppTextarea v-model="manifestText" :rows="16" placeholder='{"name":"github","version":"1.0.0","tools":[...]}' />
      </AppFormItem>
      <template #footer>
        <AppButton @click="dialogVisible = false">取消</AppButton>
        <AppButton variant="primary" :loading="submitting" @click="handleImport">导入并生成工具</AppButton>
      </template>
    </AppDialog>
  </PageShell>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { Trash2, Upload } from 'lucide-vue-next'
import { deletePlugin, importPluginManifest, listPlugins, type Plugin, type PluginManifest } from '@/api/plugin'
import {
  AppButton, AppDialog, AppFormItem, AppTable, AppTag, AppTextarea, PageShell, PageHeader, AppTabs, ContentSection, PageToolbar, AppSearch, AppSelect,
  confirm, toast, type TableColumn
} from '@/components/ui'
import { createLatestRequest, createMutationGuard, parsePluginManifest } from '@/views/extensions/workspace'

const router = useRouter()
const requestState = createLatestRequest<Plugin[]>()
const mutations = createMutationGuard()
const loading = requestState.loading
const extensionTabs = [{ name: 'tools', label: '工具' }, { name: 'plugins', label: 'Plugin' }, { name: 'mcp', label: 'MCP' }, { name: 'webhook', label: 'Webhook' }]
const extensionRoutes: Record<string, string> = { tools: '/tool', plugins: '/plugin', mcp: '/mcp', webhook: '/webhook' }
const navigateExtension = (name: string) => router.push(extensionRoutes[name]!)
const submitting = ref(false)
const dialogVisible = ref(false)
const manifestText = ref('')
const plugins = ref<Plugin[]>([])
const keyword = ref('')
const statusFilter = ref('all')
const statusOptions = [{ label: '全部状态', value: 'all' }, { label: '启用', value: '1' }, { label: '禁用', value: '0' }]
const filteredPlugins = computed(() => {
  const query = keyword.value.trim().toLowerCase()
  return plugins.value.filter(plugin => (statusFilter.value === 'all' || String(plugin.status) === statusFilter.value)
    && (!query || [plugin.name, plugin.description].some(value => value?.toLowerCase().includes(query))))
})

const columns: TableColumn[] = [
  { key: 'id', label: 'ID', width: '70px', align: 'center' },
  { key: 'name', label: '名称', width: '180px' },
  { key: 'version', label: '版本', width: '110px', align: 'center' },
  { key: 'description', label: '描述' },
  { key: 'toolCount', label: '生成工具', width: '120px', align: 'center' },
  { key: 'status', label: '状态', width: '90px', align: 'center' },
  { key: 'actions', label: '操作', width: '120px', align: 'center' }
]

onMounted(load)
onBeforeUnmount(() => { requestState.invalidate(); mutations.invalidate() })

async function load() {
  await requestState.run(listPlugins, value => { plugins.value = value })
}

function openImport() {
  manifestText.value = JSON.stringify({
    name: 'github',
    version: '1.0.0',
    description: 'GitHub integration',
    auth: { type: 'api_key', fields: ['GITHUB_TOKEN'] },
    tools: [
      {
        name: 'list_issues',
        method: 'GET',
        url: 'https://api.github.com/repos/{{owner}}/{{repo}}/issues'
      }
    ]
  }, null, 2)
  dialogVisible.value = true
}

async function handleImport() {
  let manifest: PluginManifest
  try {
    manifest = parsePluginManifest(manifestText.value)
  } catch (error) {
    toast.warning(error instanceof Error ? error.message : 'Manifest 校验失败')
    return
  }
  await mutations.run('plugin:import', async (ticket) => {
    submitting.value = true
    try {
    await importPluginManifest(manifest)
    if (!ticket.isActive()) return
    toast.success('导入成功，已生成工具')
    dialogVisible.value = false
    load()
    } catch (error) { if (ticket.isActive()) toast.error(error instanceof Error ? error.message : '导入失败') } finally { if (ticket.isActive()) submitting.value = false }
  })
}

async function handleDelete(id: number) {
  await mutations.run(`plugin:delete:${id}`, async (ticket) => {
    const ok = await confirm({ title: '删除确认', message: '确定删除该插件吗？已生成的工具不会自动删除。', confirmText: '确定删除', danger: true })
    if (!ok || !ticket.isActive()) return
    try { await deletePlugin(id); if (!ticket.isActive()) return; toast.success('删除成功'); await load() } catch (error) { if (ticket.isActive()) toast.error(error instanceof Error ? error.message : '删除失败') }
  })
}
</script>

<template>
  <div class="pb-6">
    <div class="mb-4 flex items-start justify-between gap-4">
      <h2 class="text-lg font-semibold text-zinc-800 dark:text-zinc-100">插件平台</h2>
      <AppButton variant="primary" :icon="Upload" @click="openImport">导入 Manifest</AppButton>
    </div>

    <AppCard>
      <AppTable :columns="columns" :data="plugins" :loading="loading" empty-text="还没有插件，点击右上角导入 Manifest">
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
    </AppCard>

    <AppDialog v-model="dialogVisible" title="导入 Plugin Manifest" width="720px">
      <AppFormItem label="Manifest JSON" required>
        <AppTextarea v-model="manifestText" :rows="16" placeholder='{"name":"github","version":"1.0.0","tools":[...]}' />
      </AppFormItem>
      <template #footer>
        <AppButton @click="dialogVisible = false">取消</AppButton>
        <AppButton variant="primary" :loading="submitting" @click="handleImport">导入并生成工具</AppButton>
      </template>
    </AppDialog>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { Trash2, Upload } from 'lucide-vue-next'
import { deletePlugin, importPluginManifest, listPlugins, type Plugin, type PluginManifest } from '@/api/plugin'
import {
  AppButton, AppCard, AppDialog, AppFormItem, AppTable, AppTag, AppTextarea,
  confirm, toast, type TableColumn
} from '@/components/ui'

const loading = ref(false)
const submitting = ref(false)
const dialogVisible = ref(false)
const manifestText = ref('')
const plugins = ref<Plugin[]>([])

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

async function load() {
  loading.value = true
  try { plugins.value = await listPlugins() } catch { plugins.value = [] } finally { loading.value = false }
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
    manifest = JSON.parse(manifestText.value)
  } catch {
    toast.warning('Manifest 必须是合法 JSON')
    return
  }
  if (!manifest.name || !manifest.version || !manifest.tools?.length) {
    toast.warning('Manifest 需要包含 name、version 和 tools')
    return
  }
  submitting.value = true
  try {
    await importPluginManifest(manifest)
    toast.success('导入成功，已生成工具')
    dialogVisible.value = false
    load()
  } catch { } finally { submitting.value = false }
}

async function handleDelete(id: number) {
  const ok = await confirm({ title: '删除确认', message: '确定删除该插件吗？已生成的工具不会自动删除。', confirmText: '确定删除', danger: true })
  if (!ok) return
  try { await deletePlugin(id); toast.success('删除成功'); load() } catch { }
}
</script>

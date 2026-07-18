<template>
  <PageShell>
    <PageHeader title="扩展中心" description="统一管理工具、Plugin、MCP 服务与 Webhook。"><template #actions><AppButton variant="primary" :icon="Plus" @click="openDialog()">新建 MCP 服务器</AppButton></template></PageHeader>
    <AppTabs model-value="mcp" :tabs="extensionTabs" @change="navigateExtension" />
    <PageToolbar>
      <AppSearch v-model="keyword" placeholder="搜索 MCP 名称、描述或地址" class="!w-72 max-w-72" />
      <AppSelect v-model="transportFilter" :options="filterTransportOptions" />
    </PageToolbar>
    <ContentSection title="MCP 服务器" description="管理 SSE 与受限的 stdio 服务。">
      <div v-if="requestState.error.value" class="mb-3 rounded-panel border border-danger/30 bg-danger/5 p-3 text-sm text-danger">{{ requestState.error.value }} <AppButton size="sm" variant="ghost" @click="load">重试</AppButton></div>

    <!-- MCP 服务器卡片网格 -->
    <div class="relative grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
      <div
        v-for="s in filteredServers"
        :key="s.id"
        class="flex flex-col rounded-2xl border border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-5 shadow-[0_10px_30px_-10px_rgba(0,0,0,0.04)] transition-all duration-200 ease-out hover:shadow-md"
      >
        <div class="mb-2 flex items-center gap-3">
          <div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-zinc-100 dark:bg-zinc-800/50">
            <Plug class="h-5 w-5 text-zinc-800 dark:text-zinc-100" />
          </div>
          <div class="min-w-0 flex-1">
            <div class="truncate text-sm font-semibold text-zinc-800 dark:text-zinc-100">{{ s.name }}</div>
            <div class="mt-0.5 flex items-center gap-1.5">
              <AppTag :variant="s.transport === 'sse' ? 'info' : 'warning'">{{ s.transport }}</AppTag>
              <AppTag :variant="s.enabled === 1 ? 'success' : 'info'">{{ s.enabled === 1 ? '启用' : '禁用' }}</AppTag>
            </div>
          </div>
        </div>
        <p class="line-clamp-1 text-sm text-zinc-500 dark:text-zinc-400">{{ s.description || '—' }}</p>
        <p class="mt-1.5 truncate rounded-xl bg-zinc-50 dark:bg-zinc-950 px-3 py-1.5 text-xs text-zinc-500 dark:text-zinc-400">
          {{ s.transport === 'sse' ? s.url : s.command }}
        </p>
        <div class="mt-4 flex gap-1 border-t border-zinc-200/80 dark:border-zinc-800 pt-3">
          <AppButton size="sm" variant="ghost" :icon="Zap" :loading="testingIds.has(s.id!)" @click="handleTest(s.id!)">测试</AppButton>
          <AppButton size="sm" variant="ghost" :icon="Pencil" @click="openDialog(s)">编辑</AppButton>
          <AppButton size="sm" variant="danger-ghost" :icon="Trash2" @click="handleDelete(s.id!)">删除</AppButton>
        </div>
      </div>

      <AppEmpty v-if="!loading && filteredServers.length === 0" class="col-span-full py-16" :description="servers.length ? '没有匹配的 MCP 服务器' : '还没有 MCP 服务器，点击右上角新建'" :icon="Plug" />
      <AppLoading v-if="loading" overlay />
    </div>
    </ContentSection>

    <AppDialog v-model="dialogVisible" :title="editing ? '编辑 MCP 服务器' : '新建 MCP 服务器'" width="560px" @close="resetForm">
      <AppFormItem label="名称" required>
        <AppInput v-model="form.name" placeholder="服务器名称" />
      </AppFormItem>
      <AppFormItem label="描述">
        <AppInput v-model="form.description" placeholder="用途说明" />
      </AppFormItem>
      <AppFormItem label="传输方式">
        <AppRadioGroup v-model="form.transport" :options="transportOptions" />
        <p v-if="!isAdmin" class="mt-1 text-xs text-zinc-400">stdio 类型会在服务主机执行命令，仅管理员可注册。</p>
      </AppFormItem>
      <AppFormItem v-if="form.transport === 'sse'" label="服务地址">
        <AppInput v-model="form.url" placeholder="https://host/sse" />
      </AppFormItem>
      <template v-else>
        <AppFormItem label="启动命令">
          <AppInput v-model="form.command" placeholder="如：npx" />
        </AppFormItem>
        <div class="rounded-lg border border-amber-200/70 bg-amber-50 px-3 py-2 text-xs text-amber-700 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-400">
          ⚠ stdio 将在 AI 服务主机以该命令启动子进程，等同任意命令执行，请仅注册可信服务器。参数与环境变量写入下方「配置」的 <code>args</code>/<code>env</code>。
        </div>
      </template>
      <AppFormItem label="配置">
        <AppTextarea v-model="form.config" :rows="4" placeholder="可选：JSON 配置（headers/env/args）" />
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
 * MCP 服务器注册表页：Card Layout 展示，CRUD（sse/stdio 两种传输方式），
 * 连通性测试（仅 sse 类型可与 Agent 集成）。
 */
import { ref, reactive, computed, onBeforeUnmount, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import { storeToRefs } from 'pinia'
import { Plus, Plug, Zap, Pencil, Trash2 } from 'lucide-vue-next'
import { useAuthStore } from '@/stores/auth'
import {
  listMcpServers, addMcpServer, updateMcpServer, deleteMcpServer, testMcpServer, type McpServer
} from '@/api/mcp'
import {
  AppButton, AppDialog, AppFormItem, AppInput, AppTextarea, AppRadioGroup, AppTag,
  AppEmpty, AppLoading, PageShell, PageHeader, AppTabs, ContentSection, PageToolbar, AppSearch, AppSelect, toast, confirm
} from '@/components/ui'
import { createLatestRequest, createMutationGuard, toMcpPayload } from '@/views/extensions/workspace'

const router = useRouter()
const requestState = createLatestRequest<McpServer[]>()
const mutations = createMutationGuard()
const loading = requestState.loading
const extensionTabs = [{ name: 'tools', label: '工具' }, { name: 'plugins', label: 'Plugin 插件' }, { name: 'mcp', label: 'MCP 服务' }, { name: 'webhook', label: 'Webhook 回调' }]
const extensionRoutes: Record<string, string> = { tools: '/tool', plugins: '/plugin', mcp: '/mcp', webhook: '/webhook' }
const navigateExtension = (name: string) => router.push(extensionRoutes[name]!)
const submitting = ref(false)
const testingIds = ref(new Set<number>())
const servers = ref<McpServer[]>([])
const keyword = ref('')
const transportFilter = ref('all')
const filterTransportOptions = [{ label: '全部传输', value: 'all' }, { label: 'SSE', value: 'sse' }, { label: 'stdio', value: 'stdio' }]
const filteredServers = computed(() => {
  const query = keyword.value.trim().toLowerCase()
  return servers.value.filter(server => (transportFilter.value === 'all' || server.transport === transportFilter.value)
    && (!query || [server.name, server.description, server.url, server.command].some(value => value?.toLowerCase().includes(query))))
})
const dialogVisible = ref(false)
const editing = ref<McpServer | null>(null)

const { isAdmin } = storeToRefs(useAuthStore())
// stdio 仅管理员可见可选（后端亦有 403 兜底）
const transportOptions = computed(() => {
  const opts = [{ label: 'SSE', value: 'sse' }]
  if (isAdmin.value) opts.push({ label: 'stdio', value: 'stdio' })
  return opts
})

const form = reactive<McpServer>({ name: '', description: '', transport: 'sse', url: '', command: '', config: '', enabled: 1 })

onMounted(load)
onBeforeUnmount(() => { requestState.invalidate(); mutations.invalidate() })

async function load() {
  await requestState.run(listMcpServers, value => { servers.value = value })
}

function openDialog(row?: McpServer) {
  editing.value = row || null
  if (row) Object.assign(form, row)
  else Object.assign(form, { name: '', description: '', transport: 'sse', url: '', command: '', config: '', enabled: 1 })
  dialogVisible.value = true
}
function resetForm() {
  editing.value = null
}

async function handleSubmit() {
  if (form.transport === 'stdio' && !isAdmin.value) {
    toast.warning('仅管理员可注册 stdio MCP 服务')
    return
  }
  if (!form.name.trim()) {
    toast.warning('请输入名称')
    return
  }
  await mutations.run('mcp:save', async (ticket) => {
    submitting.value = true
    try {
    const payload = toMcpPayload({ ...form, id: editing.value?.id })
    if (editing.value) await updateMcpServer(payload)
    else await addMcpServer(payload)
    if (!ticket.isActive()) return
    toast.success(editing.value ? '修改成功' : '创建成功')
    dialogVisible.value = false
    load()
    } catch (error) {
      if (ticket.isActive()) toast.error(error instanceof Error ? error.message : '保存失败')
    } finally { if (ticket.isActive()) submitting.value = false }
  })
}

async function handleDelete(id: number) {
  await mutations.run(`mcp:delete:${id}`, async (ticket) => {
    const ok = await confirm({ title: '删除确认', message: '确定删除该 MCP 服务器吗？', confirmText: '确定删除', danger: true })
    if (!ok || !ticket.isActive()) return
    try { await deleteMcpServer(id); if (!ticket.isActive()) return; toast.success('删除成功'); await load() } catch (error) { if (ticket.isActive()) toast.error(error instanceof Error ? error.message : '删除失败') }
  })
}

async function handleTest(id: number) {
  await mutations.run(`mcp:test:${id}`, async (ticket) => {
    testingIds.value = new Set(testingIds.value).add(id)
    try {
    const res = await testMcpServer(id)
    if (!ticket.isActive()) return
    if (res.reachable) {
      toast.success(`连通正常（${res.latency}ms）：${res.message}`)
    } else {
      toast.warning(`连通失败：${res.message}`)
    }
    } catch (error) { if (ticket.isActive()) toast.error(error instanceof Error ? error.message : '测试失败') } finally {
      if (!ticket.isActive()) return
      const next = new Set(testingIds.value)
      next.delete(id)
      testingIds.value = next
    }
  })
}
</script>

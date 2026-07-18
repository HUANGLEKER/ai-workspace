<template>
  <PageShell>
    <PageHeader title="记忆中心" description="管理长期偏好、项目事实、会话上下文和禁用记忆。">
      <template #actions><AppButton variant="primary" :icon="Plus" @click="openCreate">新建记忆</AppButton></template>
    </PageHeader>

    <StatStrip>
      <MetricCard label="当前结果" :value="total" hint="符合当前筛选条件" :icon="Brain" />
      <MetricCard label="本页启用" :value="enabledCount" hint="可参与语义召回" :icon="CircleCheck" />
      <MetricCard label="本页禁用" :value="disabledCount" hint="不会参与语义召回" :icon="Ban" />
      <MetricCard label="当前页" :value="`${page.page} / ${pageCount}`" hint="分页随数据量自动收敛" :icon="Files" />
    </StatStrip>

    <SplitWorkspace :aside-open="false">
      <template #main>
        <ContentSection title="记忆列表" description="按关键词、类型和状态定位记忆，选择条目查看详情或编辑。">
          <PageToolbar>
            <AppSearch v-model="filters.keyword" placeholder="搜索标题或内容" class="!w-64 max-w-64" @enter="search" />
            <AppSelect v-model="filters.memoryType" :options="memoryTypeOptions" class="!w-40 max-w-40" @change="search" />
            <AppSelect v-model="filters.status" :options="statusOptions" class="!w-36 max-w-36" @change="search" />
            <AppButton variant="primary" :icon="Search" @click="search">搜索</AppButton>
            <AppButton @click="reset">重置</AppButton>
          </PageToolbar>

          <div v-if="listError" class="rounded-panel border border-danger/30 bg-danger/5 p-5 text-sm text-danger">
            <p>记忆列表加载失败：{{ listError }}</p>
            <AppButton class="mt-3" size="sm" @click="load">重试</AppButton>
          </div>
          <div v-else class="relative grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-3" aria-live="polite">
            <button
              v-for="item in memories" :key="item.id" type="button"
              class="flex min-h-56 flex-col rounded-panel border border-line bg-surface-raised p-4 text-left shadow-panel transition hover:-translate-y-0.5 hover:shadow-float focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
              :aria-label="`查看记忆：${item.title || typeLabel(item.memoryType)}`" @click="openDetail(item)"
            >
              <span class="flex w-full items-start justify-between gap-3"><span class="min-w-0"><span class="block truncate text-sm font-semibold text-ink">{{ item.title || typeLabel(item.memoryType) }}</span><span class="mt-1 block text-xs text-ink-muted">{{ scopeLabel(item.scopeType) }} · {{ confidenceText(item.confidence) }}</span></span><AppTag :variant="item.status === 0 ? 'warning' : 'success'">{{ item.status === 0 ? '已禁用' : '启用' }}</AppTag></span>
              <span class="mt-3 line-clamp-4 whitespace-pre-wrap break-words text-sm leading-6 text-ink">{{ item.content }}</span>
              <span class="mt-auto flex flex-wrap gap-2 pt-4"><AppTag variant="info">{{ typeLabel(item.memoryType) }}</AppTag><AppTag>{{ item.sourceType || 'manual' }}</AppTag></span>
            </button>
            <AppEmpty v-if="!loading && memories.length === 0" class="col-span-full py-16" description="没有符合条件的记忆" :icon="Brain" />
            <AppLoading v-if="loading" overlay />
          </div>
          <AppPagination v-if="total > page.size" v-model:page="page.page" v-model:size="page.size" :total="total" class="mt-4" @change="load" />
        </ContentSection>
      </template>
    </SplitWorkspace>

    <ContextPanel :open="panel.snapshot.value.open" :title="panelTitle" :mode="isMobile ? 'drawer' : 'overlay'" :show-pin="false" @close="panel.close">
      <div v-if="detailLoading" class="relative min-h-40"><AppLoading overlay /></div>
      <div v-else-if="detailError" class="text-sm text-danger">{{ detailError }}<AppButton class="ml-2" size="sm" @click="retryDetail">重试</AppButton></div>
      <template v-else-if="panel.snapshot.value.kind === 'detail' && selectedMemory">
        <div class="space-y-5">
          <div><p class="text-xs text-ink-muted">标题</p><p class="mt-1 font-semibold text-ink">{{ selectedMemory.title || typeLabel(selectedMemory.memoryType) }}</p></div>
          <div><p class="text-xs text-ink-muted">内容</p><p class="mt-1 whitespace-pre-wrap break-words text-sm leading-6 text-ink">{{ selectedMemory.content }}</p></div>
          <div class="flex flex-wrap gap-2"><AppTag variant="info">{{ typeLabel(selectedMemory.memoryType) }}</AppTag><AppTag>{{ scopeLabel(selectedMemory.scopeType) }}</AppTag><AppTag :variant="selectedMemory.status === 0 ? 'warning' : 'success'">{{ selectedMemory.status === 0 ? '已禁用' : '启用' }}</AppTag></div>
          <div class="flex flex-wrap gap-2 border-t border-line pt-4"><AppButton :icon="Pencil" @click="openEdit(selectedMemory)">编辑</AppButton><AppButton v-if="selectedMemory.status !== 0" :icon="Ban" @click="handleDisable(selectedMemory.id!)">禁用</AppButton><AppButton variant="danger" :icon="Trash2" @click="handleDelete(selectedMemory.id!)">删除</AppButton></div>
        </div>
      </template>
      <template v-else-if="panel.snapshot.value.kind === 'create' || panel.snapshot.value.kind === 'edit'">
        <AppFormItem label="标题"><AppInput v-model="form.title" placeholder="一句话标题" /></AppFormItem>
        <div class="grid grid-cols-1 gap-3 sm:grid-cols-2"><AppFormItem label="类型" required><AppSelect v-model="form.memoryType" :options="memoryTypeOptions.slice(1)" /></AppFormItem><AppFormItem label="作用域" required><AppSelect v-model="form.scopeType" :options="scopeTypeOptions" /></AppFormItem></div>
        <AppFormItem label="内容" required><AppTextarea v-model="form.content" :rows="8" placeholder="稳定、可复用的上下文或偏好" /></AppFormItem>
        <div class="flex justify-end gap-2 border-t border-line pt-4"><AppButton @click="panel.close">取消</AppButton><AppButton variant="primary" :loading="submitting" @click="handleSubmit">{{ panel.snapshot.value.kind === 'edit' ? '保存修改' : '确认创建' }}</AppButton></div>
      </template>
    </ContextPanel>
  </PageShell>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { Ban, Brain, CircleCheck, Files, Pencil, Plus, Search, Trash2 } from 'lucide-vue-next'
import ContextPanel from '@/layout/components/ContextPanel.vue'
import { addMemory, deleteMemory, disableMemory, getMemory, pageMemories, updateMemory, type MemoryItem } from '@/api/memory'
import { AppButton, AppEmpty, AppFormItem, AppInput, AppLoading, AppPagination, AppSearch, AppSelect, AppTag, AppTextarea, ContentSection, MetricCard, PageHeader, PageShell, PageToolbar, SplitWorkspace, StatStrip, confirm, toast } from '@/components/ui'
import { buildMemoryPageParams, convergeMemoryPage, createMemoryMutationGuard, createMemoryWorkspaceState, toMemoryCreatePayload, toMemoryUpdatePayload } from './workspace'

const memoryTypeOptions = [{ label: '全部类型', value: 'all' }, { label: '偏好', value: 'preference' }, { label: '画像', value: 'profile' }, { label: '项目', value: 'project' }, { label: '技能', value: 'skill' }, { label: '约束', value: 'constraint' }, { label: '决策', value: 'decision' }, { label: '会话', value: 'session' }]
const scopeTypeOptions = [{ label: '全局', value: 'global' }, { label: 'Chat 对话', value: 'chat' }, { label: 'RAG 检索', value: 'rag' }, { label: 'Agent 智能体', value: 'agent' }, { label: 'Workflow 工作流', value: 'workflow' }, { label: '项目', value: 'project' }]
const statusOptions = [{ label: '全部状态', value: 'all' }, { label: '启用', value: '1' }, { label: '已禁用', value: '0' }]
const panel = createMemoryWorkspaceState()
const mutations = createMemoryMutationGuard()
const loading = ref(false), submitting = ref(false), detailLoading = ref(false)
const listError = ref(''), detailError = ref('')
const memories = ref<MemoryItem[]>([]), selectedMemory = ref<MemoryItem | null>(null), total = ref(0)
const page = reactive({ page: 1, size: 12 })
const filters = reactive({ keyword: '', memoryType: 'all', status: 'all' })
const form = reactive<MemoryItem>({ memoryType: 'preference', scopeType: 'global', content: '', title: '' })
const mobileQuery = window.matchMedia('(max-width: 767px)')
const isMobile = ref(mobileQuery.matches)
const updateMobile = (event: MediaQueryListEvent) => { isMobile.value = event.matches }
const enabledCount = computed(() => memories.value.filter(item => item.status !== 0).length)
const disabledCount = computed(() => memories.value.filter(item => item.status === 0).length)
const pageCount = computed(() => Math.max(1, Math.ceil(total.value / page.size)))
const panelTitle = computed(() => panel.snapshot.value.kind === 'create' ? '新建记忆' : panel.snapshot.value.kind === 'edit' ? '编辑记忆' : '记忆详情')

onMounted(() => { mobileQuery.addEventListener('change', updateMobile); load() })
onBeforeUnmount(() => { mobileQuery.removeEventListener('change', updateMobile); mutations.invalidate(); panel.dispose() })

async function load() {
  const ticket = panel.issueRequest('list')
  loading.value = true; listError.value = ''
  try {
    const result = await pageMemories(buildMemoryPageParams(page, filters))
    if (!panel.acceptRequest(ticket, 'list')) return
    memories.value = result.records; total.value = result.total
    const nextPage = convergeMemoryPage(page.page, page.size, result.total)
    if (nextPage !== page.page) { page.page = nextPage; await load() }
  } catch (error) {
    if (!panel.acceptRequest(ticket, 'list')) return
    listError.value = error instanceof Error ? error.message : '请稍后重试'
  } finally { if (panel.acceptRequest(ticket, 'list')) loading.value = false }
}
function search() { page.page = 1; load() }
function reset() { Object.assign(filters, { keyword: '', memoryType: 'all', status: 'all' }); search() }
function resetForm() {
  Object.assign(form, { memoryType: 'preference', scopeType: 'global', content: '', title: '' })
  delete form.id; delete form.userId; delete form.scopeId; delete form.sourceType; delete form.sourceId
  delete form.confidence; delete form.status; delete form.createTime; delete form.updateTime
}
function openCreate() { resetForm(); detailLoading.value = false; detailError.value = ''; panel.open('create') }
async function openDetail(item: MemoryItem) { panel.open('detail', item.id!); selectedMemory.value = item; await loadDetail(item.id!) }
async function loadDetail(id: number) {
  const ticket = panel.issueRequest('detail', id); detailLoading.value = true; detailError.value = ''
  try { const item = await getMemory(id); if (panel.acceptRequest(ticket, 'detail', id)) selectedMemory.value = item }
  catch (error) { if (panel.acceptRequest(ticket, 'detail', id)) detailError.value = error instanceof Error ? error.message : '详情加载失败' }
  finally { if (panel.acceptRequest(ticket, 'detail', id)) detailLoading.value = false }
}
function retryDetail() { const id = panel.snapshot.value.id; if (id != null) loadDetail(id) }
function openEdit(item: MemoryItem) { selectedMemory.value = item; detailLoading.value = false; detailError.value = ''; resetForm(); Object.assign(form, toMemoryUpdatePayload(item)); panel.open('edit', item.id!) }
async function handleSubmit() {
  if (!form.memoryType || !form.scopeType || !form.content.trim()) { toast.warning('请填写类型、作用域和内容'); return }
  const ticket = mutations.run('submit')
  if (!ticket) return
  submitting.value = true
  const id = panel.snapshot.value.kind === 'edit' ? panel.snapshot.value.id : null
  try {
    await (id == null ? addMemory(toMemoryCreatePayload(form)) : updateMemory(id, toMemoryUpdatePayload(form)))
    if (!mutations.isActive(ticket)) return
    toast.success(id == null ? '创建成功' : '更新成功'); panel.close(); await load()
  } catch {
    if (mutations.isActive(ticket)) toast.error(id == null ? '创建失败，请重试' : '更新失败，请重试')
  } finally {
    if (mutations.isActive(ticket)) submitting.value = false
    mutations.finish(ticket)
  }
}
async function handleDisable(id: number) {
  const ticket = mutations.run('danger')
  if (!ticket) return
  try {
    if (!await confirm({ title: '禁用记忆', message: '禁用后不会再参与语义召回。', confirmText: '确认禁用' }) || !mutations.isActive(ticket)) return
    await disableMemory(id)
    if (!mutations.isActive(ticket)) return
    toast.success('已禁用'); panel.close(); await load()
  } catch {
    if (mutations.isActive(ticket)) toast.error('禁用失败，请重试')
  } finally { mutations.finish(ticket) }
}
async function handleDelete(id: number) {
  const ticket = mutations.run('danger')
  if (!ticket) return
  try {
    if (!await confirm({ title: '删除记忆', message: '确定删除该记忆吗？', confirmText: '删除', danger: true }) || !mutations.isActive(ticket)) return
    await deleteMemory(id)
    if (!mutations.isActive(ticket)) return
    toast.success('删除成功'); panel.close(); total.value = Math.max(0, total.value - 1); page.page = convergeMemoryPage(page.page, page.size, total.value); await load()
  } catch {
    if (mutations.isActive(ticket)) toast.error('删除失败，请重试')
  } finally { mutations.finish(ticket) }
}
function typeLabel(type: string) { return memoryTypeOptions.find(option => option.value === type)?.label || type }
function scopeLabel(scope: string) { return scopeTypeOptions.find(option => option.value === scope)?.label || scope }
function confidenceText(value?: number) { return `置信度 ${Math.round((value ?? 1) * 100)}%` }
</script>

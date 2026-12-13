<template>
  <PageShell max-width="full" variant="immersive" gap="lg" class="workflow-page">
    <PageHeader title="工作流" description="在同一工作区编排、运行并追踪多步骤 AI 自动化。">
      <template #actions><AppButton variant="primary" :icon="Plus" @click="openDialog()">新建工作流</AppButton></template>
    </PageHeader>

    <div
      v-if="panel.snapshot.value.open && panel.snapshot.value.kind === 'definition'"
      ref="canvasDialog"
      role="dialog"
      aria-modal="true"
      aria-labelledby="workflow-canvas-title"
      tabindex="-1"
      class="fixed inset-0 z-[8200] flex min-w-0 flex-col bg-surface p-3 outline-none md:p-5"
      @keydown="canvasController.keydown"
    >
      <header class="mb-3 flex items-center justify-between gap-3">
        <div><h2 id="workflow-canvas-title" class="text-lg font-semibold text-ink">工作流编排画布</h2><p class="text-sm text-ink-muted">画布草稿会持续保留，完成后返回表单保存。</p></div>
        <AppButton variant="primary" @click="closeCanvas">完成编排</AppButton>
      </header>
      <div :class="immersiveCanvasViewportClass"><WorkflowCanvas v-model="formDefinition" immersive /></div>
    </div>

    <SplitWorkspace aside-width="lg">
      <template #main>
        <AppTabs v-model="activeTab" :tabs="tabs">
          <template #workflows>
            <ContentSection title="工作流定义" description="选择一个工作流后直接编辑画布或进入运行上下文。">
              <template #actions><AppButton size="sm" variant="secondary" :loading="loading" @click="load">刷新</AppButton></template>
              <div v-if="loadError" class="rounded-panel border border-danger/30 bg-danger/5 p-5 text-sm text-danger">
                <p>{{ loadError }}</p><AppButton class="mt-3" size="sm" variant="secondary" @click="load">重试</AppButton>
              </div>
              <div v-else class="relative grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
                <article v-for="w in workflows" :key="w.id" class="flex flex-col rounded-panel border border-line bg-surface-raised p-5 shadow-panel">
                  <div class="mb-3 flex items-center gap-3"><div class="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-subtle"><Workflow class="h-5 w-5 text-brand" /></div><div class="min-w-0 flex-1"><h3 class="truncate text-sm font-semibold text-ink">{{ w.name }}</h3><AppTag :variant="w.enabled === 1 ? 'success' : 'info'">{{ w.enabled === 1 ? '启用' : '禁用' }}</AppTag></div></div>
                  <p class="line-clamp-2 flex-1 text-sm text-ink-muted">{{ w.description || '暂无描述' }}</p>
                  <p class="mt-2 text-xs text-ink-subtle">模型：{{ w.model || '默认' }}</p>
                  <div class="mt-4 flex flex-wrap gap-1 border-t border-line pt-3">
                    <AppButton size="sm" variant="ghost" :icon="Play" @click="openRun(w)">运行</AppButton>
                    <AppButton size="sm" variant="ghost" @click="openDefinition(w)">画布</AppButton>
                    <AppButton size="sm" variant="ghost" :icon="Pencil" @click="openDialog(w)">编辑</AppButton>
                    <AppButton size="sm" variant="danger-ghost" :icon="Trash2" @click="handleDelete(w.id!)">删除</AppButton>
                  </div>
                </article>
                <AppEmpty v-if="!loading && workflows.length === 0" class="col-span-full py-16" description="还没有工作流，创建后即可开始编排" :icon="Workflow" />
                <AppLoading v-if="loading" overlay />
              </div>
            </ContentSection>
          </template>

          <template #runs>
            <ContentSection title="运行记录" description="查看步骤、重试失败运行，或取消仍在执行的任务。">
              <template #actions><AppButton size="sm" variant="secondary" :loading="runsLoading" @click="loadRuns">刷新</AppButton></template>
              <div v-if="runsError" class="rounded-panel border border-danger/30 bg-danger/5 p-5 text-sm text-danger">{{ runsError }}<AppButton class="ml-3" size="sm" variant="secondary" @click="loadRuns">重试</AppButton></div>
              <div v-else class="divide-y divide-line rounded-panel border border-line bg-surface-raised px-4">
                <div v-for="run in runs" :key="run.id" class="flex flex-wrap items-center gap-3 py-3"><div class="min-w-0 flex-1"><div class="flex items-center gap-2"><strong class="text-sm text-ink">#{{ run.id }}</strong><AppTag :variant="statusVariant(run.status)">{{ localizeStatus(run.status) }}</AppTag></div><p class="mt-1 truncate text-xs text-ink-subtle">工作流 #{{ run.workflowId }} · {{ run.createTime || '-' }}</p></div><AppButton size="sm" variant="ghost" @click="openSteps(run.id)">步骤</AppButton><AppButton size="sm" variant="ghost" @click="followRun(run)">查看运行</AppButton><AppButton v-if="canCancel(run.status)" size="sm" variant="danger-ghost" @click="cancelRun(run.id)">取消</AppButton></div>
                <AppEmpty v-if="!runsLoading && runs.length === 0" class="py-10" description="暂无运行记录" /><AppLoading v-if="runsLoading" />
              </div>
            </ContentSection>
          </template>

          <template #approvals>
            <ContentSection title="待审批" description="需要人工判断的工作流节点会集中显示在这里。">
              <template #actions><AppButton size="sm" variant="secondary" :loading="approvalsLoading" @click="loadApprovals">刷新</AppButton></template>
              <div v-if="approvalsError" class="rounded-panel border border-danger/30 bg-danger/5 p-5 text-sm text-danger">{{ approvalsError }}<AppButton class="ml-3" size="sm" variant="secondary" @click="loadApprovals">重试</AppButton></div>
              <div v-else class="grid gap-3"><button v-for="approval in approvals" :key="approval.id" type="button" class="rounded-panel border border-line bg-surface-raised p-4 text-left shadow-panel focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]" @click="openApproval(approval)"><div class="flex items-center justify-between"><strong class="text-sm text-ink">运行 #{{ approval.runId }}</strong><AppTag variant="warning">{{ localizeStatus(approval.status) }}</AppTag></div><p class="mt-2 text-xs text-ink-muted">节点 {{ approval.nodeId }} · 点击处理</p></button><AppEmpty v-if="!approvalsLoading && approvals.length === 0" class="py-10" description="暂无待审批" /><AppLoading v-if="approvalsLoading" /></div>
            </ContentSection>
          </template>
        </AppTabs>
      </template>
      <template #aside>
        <ContentSection title="工作区提示" description="画布采用沉浸式主区域；运行、步骤与审批在右侧上下文中完成。"><div class="rounded-panel border border-line bg-surface-raised p-4 text-sm leading-6 text-ink-muted">切换或关闭上下文不会丢失当前运行结果、步骤和未保存的画布定义。</div></ContentSection>
      </template>
    </SplitWorkspace>

    <AppDialog v-model="dialogVisible" :title="editing ? '编辑工作流' : '新建工作流'" width="560px" @close="resetForm">
      <AppFormItem label="名称" required><AppInput v-model="form.name" placeholder="给工作流起个名字" /></AppFormItem>
      <AppFormItem label="描述"><AppInput v-model="form.description" placeholder="一句话描述用途" /></AppFormItem>
      <AppFormItem label="编排"><div class="flex items-center gap-2"><AppButton data-workflow-canvas-trigger variant="secondary" :icon="Workflow" @click="openDefinition()">打开沉浸式画布</AppButton><span class="text-xs text-ink-subtle">{{ definitionSummary }}</span></div></AppFormItem>
      <AppFormItem label="模型"><AppSelect v-model="form.model" :options="modelOptions" placeholder="留空使用默认模型" /></AppFormItem>
      <AppFormItem label="状态"><AppRadioGroup v-model="form.enabled" numeric :options="[{ label: '启用', value: 1 }, { label: '禁用', value: 0 }]" /></AppFormItem>
      <template #footer><AppButton @click="dialogVisible = false">取消</AppButton><AppButton variant="primary" :loading="submitting" @click="handleSubmit">{{ editing ? '保存修改' : '确认创建' }}</AppButton></template>
    </AppDialog>

    <ContextPanel :open="panel.snapshot.value.open && panel.snapshot.value.kind !== 'definition'" :title="panelTitle" mode="overlay" @close="panel.close">
      <template v-if="panel.snapshot.value.kind === 'run'">
        <AppTextarea v-model="runPrompt" :rows="3" placeholder="输入提示词 (prompt)" />
        <div class="mt-3 flex items-center justify-between gap-3"><label class="flex items-center gap-2 text-sm text-ink-muted"><AppSwitch v-model="runUseMemory" />使用记忆</label><AppButton variant="primary" :loading="running" :disabled="runStatus === 'UNKNOWN' && panel.currentRunWorkflowId.value === runTarget?.id" @click="doRun">{{ panel.hasUnconfirmedAttempt.value ? '恢复运行请求' : '运行' }}</AppButton></div>
        <p v-if="panel.hasUnconfirmedAttempt.value && !running" role="status" class="mt-3 text-sm text-ink-muted">启动结果尚未确认。恢复时将使用上次提交的输入，避免重复执行。</p><p v-if="runError" class="mt-4 rounded-xl border border-danger/30 bg-danger/5 p-3 text-sm text-danger">运行提示：{{ runError }}</p>
        <p v-if="panel.streamError.value" role="status" class="mt-3 text-sm text-ink-muted">{{ panel.streamError.value }}，正在恢复连接。</p><p v-if="runStatus === 'UNKNOWN'" class="mt-3 text-sm text-warning">执行结果待核实，请先检查外部操作结果，避免重复执行。</p><div v-if="runStatus" class="mt-5"><div class="mb-2 flex items-center gap-2 text-sm font-semibold text-ink">{{ runResultLabel }}：<AppTag :variant="statusVariant(runStatus)">{{ localizeStatus(runStatus) }}</AppTag></div><pre v-if="runOutput" class="whitespace-pre-wrap break-words rounded-xl bg-surface-sunken p-3 text-sm text-ink">{{ runOutput }}</pre></div>
      </template>
      <template v-else-if="panel.snapshot.value.kind === 'steps'">
        <div v-if="stepsError" class="text-sm text-danger">{{ stepsError }}<AppButton class="ml-2" size="sm" @click="openSteps(panel.snapshot.value.id!)">重试</AppButton></div><AppLoading v-else-if="stepsLoading" /><RunTimeline v-else-if="runSteps.length" :steps="runSteps.map(normalizeTimelineStep)" /><AppEmpty v-else description="该运行暂无步骤" />
      </template>
      <template v-else-if="selectedApproval"><ApprovalCard :approval="selectedApproval" @approve="handleApproval(selectedApproval.id, true)" @reject="handleApproval(selectedApproval.id, false)" /></template>
    </ContextPanel>
  </PageShell>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Pencil, Play, Plus, Trash2, Workflow } from 'lucide-vue-next'
import ContextPanel from '@/layout/components/ContextPanel.vue'
import RunTimeline from '@/components/RunTimeline.vue'
import ApprovalCard from '@/components/workflow/ApprovalCard.vue'
import WorkflowCanvas from '@/components/workflow/WorkflowCanvas.vue'
import { normalizeTimelineStep } from '@/components/ui/display'
import { AppButton, AppDialog, AppEmpty, AppFormItem, AppInput, AppLoading, AppRadioGroup, AppSelect, AppSwitch, AppTabs, AppTag, AppTextarea, ContentSection, PageHeader, PageShell, SplitWorkspace, confirm, toast } from '@/components/ui'
import { addWorkflow, approveWorkflowApproval, cancelWorkflowRun, deleteWorkflow, listWorkflowApprovals, listWorkflowRunSteps, listWorkflows, pageWorkflowRuns, rejectWorkflowApproval, getWorkflowRun, isWorkflowTerminal, runWorkflow, updateWorkflow, type Workflow as WorkflowType, type WorkflowApproval, type WorkflowRunRecord } from '@/api/workflow'
import { listModels } from '@/api/chat'
import { localizeStatus } from '@/locales/zh-CN'
import { createWorkflowRunTracker } from './run-tracker'
import { branchError } from '@/components/workflow/branches'
import { createImmersiveDialogController, createWorkflowWorkspaceState, immersiveCanvasViewportClass, settleWorkflowMutation, submitWorkflowMutation, toWorkflowMutationPayload } from './workspace'

const route = useRoute(), router = useRouter()
let selectionGeneration = 0
const panel = createWorkflowWorkspaceState()
const tracker = createWorkflowRunTracker(panel, undefined, () => { void loadRuns(); void loadApprovals() })
const activeTab = ref('workflows')
const tabs = [{ name: 'workflows', label: '工作流' }, { name: 'runs', label: '运行记录' }, { name: 'approvals', label: '待审批' }]
const workflows = ref<WorkflowType[]>([]), runs = ref<WorkflowRunRecord[]>([]), approvals = ref<WorkflowApproval[]>([]), models = ref<{ modelName?: string }[]>([])
const loading = ref(false), runsLoading = ref(false), approvalsLoading = ref(false), stepsLoading = ref(false), submitting = ref(false)
const loadError = ref(''), runsError = ref(''), approvalsError = ref(''), stepsError = ref('')
const dialogVisible = ref(false), editing = ref<WorkflowType | null>(null), runTarget = ref<WorkflowType | null>(null), selectedApproval = ref<WorkflowApproval | null>(null)
const runPrompt = ref(''), runUseMemory = ref(false)
const form = reactive<WorkflowType>({ name: '', description: '', definition: '', model: '', enabled: 1 })
const runOutput = panel.runOutput, runStatus = panel.runStatus, runError = panel.runError, runSteps = panel.runSteps, running = panel.running
const canvasDialog = ref<HTMLElement | null>(null)
let returnToEditDialog = false
const canvasController = createImmersiveDialogController(closeCanvas)

const modelOptions = computed(() => models.value.filter(m => m.modelName).map(m => ({ label: m.modelName!, value: m.modelName! })))
const formDefinition = computed({
  get: () => form.definition || '',
  set: (value: string) => { form.definition = value }
})
const definitionSummary = computed(() => { if (!form.definition?.trim()) return '空（运行默认单节点）'; try { const n = (JSON.parse(form.definition).nodes || []).length; return n ? `${n} 个节点` : '空（运行默认单节点）' } catch { return '自定义定义' } })
const panelTitle = computed(() => panel.snapshot.value.kind === 'run' ? `运行 · ${runTarget.value?.name || ''}` : panel.snapshot.value.kind === 'steps' ? `运行 #${panel.snapshot.value.id} 步骤` : '处理审批')
const runResultLabel = computed(() => panel.currentRunWorkflowId.value === runTarget.value?.id ? '本次运行状态' : `保留的工作流 #${panel.currentRunWorkflowId.value ?? '-'} 运行状态`)

watch(panel.currentRunId, runId => {
  if (runId) void router.replace({ query: { ...route.query, runId: String(runId) } })
})
onMounted(() => {
  void load(); void loadModels(); void loadRuns(); void loadApprovals()
  const runId = Number(route.query.runId)
  if (Number.isSafeInteger(runId) && runId > 0) void restoreRun(runId)
})
onBeforeUnmount(() => { selectionGeneration++; tracker.stop(); panel.dispose(); canvasController.close() })
async function load() { const ticket = panel.issueRequest('workflows'); loading.value = true; loadError.value = ''; try { const data = await listWorkflows(); if (panel.acceptRequest(ticket, 'workflows')) workflows.value = data } catch { if (panel.acceptRequest(ticket, 'workflows')) loadError.value = '工作流加载失败，请重试。' } finally { if (panel.acceptRequest(ticket, 'workflows')) loading.value = false } }
async function loadModels() { const ticket = panel.issueRequest('models'); try { const data = await listModels(); if (panel.acceptRequest(ticket, 'models')) models.value = data } catch { if (panel.acceptRequest(ticket, 'models')) models.value = [] } }
async function loadRuns() { const ticket = panel.issueRequest('runs'); runsLoading.value = true; runsError.value = ''; try { const page = await pageWorkflowRuns(1, 10); if (panel.acceptRequest(ticket, 'runs')) runs.value = page.records || [] } catch { if (panel.acceptRequest(ticket, 'runs')) runsError.value = '运行记录加载失败，请重试。' } finally { if (panel.acceptRequest(ticket, 'runs')) runsLoading.value = false } }
async function loadApprovals() { const ticket = panel.issueRequest('approvals'); approvalsLoading.value = true; approvalsError.value = ''; try { const data = await listWorkflowApprovals('PENDING'); if (panel.acceptRequest(ticket, 'approvals')) approvals.value = data } catch { if (panel.acceptRequest(ticket, 'approvals')) approvalsError.value = '审批加载失败，请重试。' } finally { if (panel.acceptRequest(ticket, 'approvals')) approvalsLoading.value = false } }
function cleanForm() { Object.assign(form, { name: '', description: '', definition: '', model: '', enabled: 1 }) }
function openDialog(row?: WorkflowType) { editing.value = row || null; if (row) Object.assign(form, toWorkflowMutationPayload(row)); else cleanForm(); dialogVisible.value = true }
function resetForm() { editing.value = null }
function invalidateVisibleLoads() { loading.value = false; runsLoading.value = false; approvalsLoading.value = false; stepsLoading.value = false }
async function openDefinition(row?: WorkflowType) { if (row) { editing.value = row; Object.assign(form, toWorkflowMutationPayload(row)) }; returnToEditDialog = dialogVisible.value || Boolean(row); dialogVisible.value = false; invalidateVisibleLoads(); panel.open('definition', row?.id ?? editing.value?.id ?? null); await nextTick(); if (canvasDialog.value) canvasController.open(canvasDialog.value) }
async function closeCanvas() { panel.close(); canvasController.close(); if (returnToEditDialog) { dialogVisible.value = true; await nextTick(); document.querySelector<HTMLElement>('[data-workflow-canvas-trigger]')?.focus() } returnToEditDialog = false }
function openRun(row: WorkflowType) { invalidateVisibleLoads(); runTarget.value = row; runPrompt.value = ''; runUseMemory.value = false; panel.open('run', row.id ?? null) }
function openApproval(approval: WorkflowApproval) { invalidateVisibleLoads(); selectedApproval.value = approval; panel.open('approval', approval.id) }
async function handleSubmit() {
  if (!form.name.trim()) return toast.warning('请输入名称')
  const error = branchError(form.definition || '')
  if (error) return toast.warning(error)
  submitting.value = true; try { const saved = await settleWorkflowMutation(() => submitWorkflowMutation({ add: addWorkflow, update: updateWorkflow }, form, editing.value?.id ?? null)); if (!saved) return; toast.success(editing.value ? '修改成功' : '创建成功'); dialogVisible.value = false; await load() } finally { submitting.value = false } }
async function handleDelete(id: number) { if (!await confirm({ title: '删除确认', message: '确定删除该工作流吗？', confirmText: '确定删除', danger: true })) return; if (!await settleWorkflowMutation(() => deleteWorkflow(id))) return; toast.success('删除成功'); await load() }
async function doRun() {
  if (!runTarget.value?.id || panel.running.value) return
  tracker.stop()
  selectionGeneration++
  const token = panel.beginRun(runTarget.value.id, runPrompt.value, runUseMemory.value)
  runPrompt.value = token.input
  runUseMemory.value = token.useMemory
  try {
    const accepted = await runWorkflow(token.workflowId, token.input, token.useMemory, token.idempotencyKey)
    if (panel.acceptRun(token, accepted)) void tracker.follow(accepted)
  } catch (error) {
    panel.failRun(token, error instanceof Error ? error.message : '运行请求未确认；再次点击运行将恢复同一次请求。')
  }
}
function followRun(run: WorkflowRunRecord) {
  selectionGeneration++
  tracker.stop()
  runTarget.value = workflows.value.find(workflow => workflow.id === run.workflowId) || { id: run.workflowId, name: `#${run.workflowId}` }
  panel.open('run', run.workflowId)
  const token = panel.beginTracking(run.workflowId)
  const accepted = { runId: run.id, status: run.status, statusUrl: `/api/workflow/run/${run.id}`, eventsUrl: `/api/workflow/run/${run.id}/events` }
  if (panel.acceptRun(token, accepted)) void tracker.follow(accepted)
}
async function restoreRun(runId: number) {
  const generation = ++selectionGeneration
  try {
    const run = await getWorkflowRun(runId)
    if (generation === selectionGeneration) followRun(run)
  } catch {
    if (generation === selectionGeneration) runsError.value = '运行状态恢复失败，请从运行记录重试。'
  }
}
async function openSteps(runId: number) { invalidateVisibleLoads(); panel.open('steps', runId); const ticket = panel.issueRequest('steps', runId); stepsLoading.value = true; stepsError.value = ''; try { const data = await listWorkflowRunSteps(runId); if (panel.acceptRequest(ticket, 'steps', runId) && panel.snapshot.value.kind === 'steps' && panel.snapshot.value.id === runId) runSteps.value = data } catch { if (panel.acceptRequest(ticket, 'steps', runId)) stepsError.value = '步骤加载失败，请重试。' } finally { if (panel.acceptRequest(ticket, 'steps', runId)) stepsLoading.value = false } }
async function cancelRun(id: number) { if (!await settleWorkflowMutation(() => cancelWorkflowRun(id))) return; toast.success('已取消'); await loadRuns() }
async function handleApproval(id: number, approve: boolean) { const handled = await settleWorkflowMutation(() => approve ? approveWorkflowApproval(id) : rejectWorkflowApproval(id)); if (!handled) return; toast.success('审批已处理'); panel.close(); selectedApproval.value = null; await Promise.all([loadApprovals(), loadRuns()]) }
function canCancel(status: string) { return !isWorkflowTerminal(status) }
function statusVariant(status: string): 'success' | 'danger' | 'warning' | 'info' { if (['SUCCEEDED'].includes(status)) return 'success'; if (['FAILED', 'CANCELLED', 'UNKNOWN', 'failed'].includes(status)) return 'danger'; if (['APPROVAL_REQUIRED', 'WAITING', 'PENDING'].includes(status)) return 'warning'; return 'info' }
</script>

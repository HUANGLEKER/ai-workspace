<template>
  <PageShell max-width="full" variant="split">
    <PageHeader title="Agent 工作区" description="配置 Agent 与 Team，并在不打断任务的运行面板中查看执行轨迹。" :icon="Bot">
      <template #actions>
        <AppButton variant="secondary" :icon="Plus" @click="openTeamDialog()">新建 Team</AppButton>
        <AppButton variant="primary" :icon="Plus" @click="openDialog()">新建 Agent</AppButton>
      </template>
    </PageHeader>

    <AppTabs v-model="resourceTab" :tabs="resourceTabs">
      <template #agent><ResourceWorkspace type="agent" /></template>
      <template #team><ResourceWorkspace type="team" /></template>
    </AppTabs>

    <section class="rounded-panel border border-line bg-surface-raised p-5 shadow-panel" aria-labelledby="marketplace-title">
      <div class="mb-3 flex items-center justify-between"><h2 id="marketplace-title" class="text-sm font-semibold text-ink">模板市场</h2><span class="text-xs text-ink-muted">{{ templates.length }} 个模板</span></div>
      <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <article v-for="tpl in templates" :key="tpl.id" class="rounded-control border border-line bg-surface p-4">
          <div class="flex items-start justify-between gap-2"><div><h3 class="text-sm font-semibold text-ink">{{ tpl.name }}</h3><p class="text-xs text-ink-muted">{{ tpl.role }}</p></div><AppButton size="sm" variant="ghost" @click="handleImportTemplate(tpl.id)">导入</AppButton></div>
          <p class="mt-2 line-clamp-2 text-xs text-ink-muted">{{ tpl.description || tpl.systemPrompt }}</p>
        </article>
        <div v-if="templateError" role="alert" class="flex items-center gap-2 text-sm text-red-600"><span>{{ templateError }}</span><AppButton size="sm" variant="ghost" @click="templateLoader.load()">重试</AppButton></div>
        <AppEmpty v-else-if="!templates.length" description="暂无模板" :icon="Bot" />
      </div>
    </section>

    <AppDialog v-model="dialogVisible" :title="editing ? '编辑 Agent' : '新建 Agent'" width="560px" @close="resetForm">
      <AppFormItem label="名称" required><AppInput v-model="form.name" placeholder="给 Agent 起个名字" /></AppFormItem>
      <AppFormItem label="描述"><AppInput v-model="form.description" placeholder="一句话描述用途" /></AppFormItem>
      <AppFormItem label="系统提示词"><AppTextarea v-model="form.systemPrompt" :rows="4" placeholder="定义 Agent 的角色与行为" /></AppFormItem>
      <AppFormItem label="模型"><AppSelect v-model="form.model" :options="modelOptions" :disabled="optionResources.model.loading.value" :placeholder="optionResources.model.loading.value ? '模型加载中…' : '留空使用默认模型'" /><OptionStatus :resource="optionResources.model" /></AppFormItem>
      <AppFormItem label="工具"><fieldset :disabled="optionResources.tool.loading.value"><AppMultiSelect v-model="selectedTools" :options="toolOptions.map(t => t.name)" :placeholder="optionResources.tool.loading.value ? '工具加载中…' : '选择工具'" /></fieldset><OptionStatus :resource="optionResources.tool" /></AppFormItem>
      <AppFormItem label="MCP 服务器"><fieldset :disabled="optionResources.mcp.loading.value"><AppMultiSelect v-model="selectedMcp" :options="mcpOptions.map(s => s.name)" :placeholder="optionResources.mcp.loading.value ? 'MCP 加载中…' : '选择 MCP 服务器'" /></fieldset><OptionStatus :resource="optionResources.mcp" /></AppFormItem>
      <AppFormItem label="状态"><AppRadioGroup v-model="form.enabled" numeric :options="[{ label: '启用', value: 1 }, { label: '禁用', value: 0 }]" /></AppFormItem>
      <template #footer><AppButton @click="dialogVisible = false">取消</AppButton><AppButton variant="primary" :loading="submitting" @click="handleSubmit">保存</AppButton></template>
    </AppDialog>

    <AppDialog v-model="teamDialogVisible" :title="editingTeam ? '编辑 Agent Team' : '新建 Agent Team'" width="560px" @close="resetTeamForm">
      <AppFormItem label="名称" required><AppInput v-model="teamForm.name" /></AppFormItem>
      <AppFormItem label="描述"><AppInput v-model="teamForm.description" /></AppFormItem>
      <AppFormItem label="成员 Agent"><AppMultiSelect v-model="selectedTeamAgents" :options="Object.keys(agentLabels)" :labels="agentLabels" /></AppFormItem>
      <AppFormItem label="最大步骤"><AppInput v-model="teamMaxSteps" /></AppFormItem>
      <template #footer><AppButton @click="teamDialogVisible = false">取消</AppButton><AppButton variant="primary" :loading="teamSubmitting" @click="handleTeamSubmit">保存</AppButton></template>
    </AppDialog>

    <ContextPanel :open="runWorkspace.snapshot.value.open" :title="runPanelTitle" mode="overlay" @close="closeRunPanel">
      <div class="space-y-4">
        <div class="rounded-control border border-line bg-surface p-3">
          <AppTextarea v-model="runInput" :rows="3" :placeholder="runWorkspace.snapshot.value.type === 'team' ? '输入团队任务' : '输入问题或指令'" />
          <div class="mt-3 flex items-center justify-between gap-3">
            <label v-if="runWorkspace.snapshot.value.type === 'agent'" class="flex items-center gap-2 text-sm text-ink-muted"><AppSwitch v-model="runUseMemory" />使用记忆</label><span v-else />
            <AppButton variant="primary" :loading="runWorkspace.running.value" @click="doRun">运行</AppButton>
          </div>
        </div>
        <p v-if="runWorkspace.error.value" role="alert" class="rounded-control bg-red-50 p-3 text-sm text-red-700">{{ runWorkspace.error.value }}</p>
        <AppTabs :model-value="runWorkspace.snapshot.value.tab" :tabs="runTabs" @update:model-value="selectRunTab">
          <template #timeline><RunTimeline v-if="runWorkspace.steps.value.length" :steps="runWorkspace.steps.value.map(normalizeTimelineStep)" /><AppEmpty v-else description="运行后将在这里显示执行轨迹" /></template>
          <template #output><pre v-if="runWorkspace.output.value" class="whitespace-pre-wrap break-words rounded-control bg-surface p-3 text-sm text-ink">{{ runWorkspace.output.value }}</pre><AppEmpty v-else description="暂无输出" /></template>
          <template #context><div class="space-y-2 text-sm text-ink-muted"><p>目标：{{ runPanelTitle }}</p><p v-if="runWorkspace.snapshot.value.type === 'agent'">记忆：{{ runUseMemory ? '启用' : '关闭' }}</p><p v-if="runWorkspace.running.value">面板关闭后任务会继续在后台运行。</p></div></template>
        </AppTabs>
      </div>
    </ContextPanel>
  </PageShell>
</template>

<script setup lang="ts">
import { teamMembers } from './teamMembers'
import { computed, defineComponent, h, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { Bot, Pencil, Play, Plus, Trash2 } from 'lucide-vue-next'
import ContextPanel from '@/layout/components/ContextPanel.vue'
import RunTimeline from '@/components/RunTimeline.vue'
import { normalizeTimelineStep } from '@/components/ui/display'
import { addAgent, addAgentTeam, deleteAgent, deleteAgentTeam, importAgentTemplate, listAgents, listAgentTemplates, pageAgentTeams, runAgentStream, runAgentTeam, updateAgent, updateAgentTeam, type Agent, type AgentTeam, type AgentTemplate } from '@/api/agent'
import { listModels } from '@/api/chat'
import { listTools, type Tool } from '@/api/tool'
import { listMcpServers, type McpServer } from '@/api/mcp'
import { AppButton, AppDialog, AppEmpty, AppFormItem, AppInput, AppMultiSelect, AppRadioGroup, AppSelect, AppSwitch, AppTabs, AppTag, AppTextarea, PageHeader, PageShell, SplitWorkspace, confirm, toast } from '@/components/ui'
import { createRunWorkspaceState, type RunWorkspaceTab } from './workspace'
import { createResourceLoader } from './resourceLoader'
import { createOptionResourcePresenter } from './optionResources'

const submitting = ref(false), teamSubmitting = ref(false)
const agentLoader = createResourceLoader(listAgents, [] as Agent[])
const teamLoader = createResourceLoader(async () => {
  const res = await pageAgentTeams({ page: 1, size: 20 }) as unknown as { records?: AgentTeam[]; list?: AgentTeam[] }
  return res.records ?? res.list ?? []
}, [] as AgentTeam[])
const templateLoader = createResourceLoader(listAgentTemplates, [] as AgentTemplate[])
const modelLoader = createResourceLoader(listModels, [] as { modelName?: string }[])
const toolLoader = createResourceLoader(listTools, [] as Tool[])
const mcpLoader = createResourceLoader(listMcpServers, [] as McpServer[])
const agents = agentLoader.data, teams = teamLoader.data, templates = templateLoader.data
const models = modelLoader.data, toolOptions = toolLoader.data, mcpOptions = mcpLoader.data
const templateError = templateLoader.error
const optionResources = createOptionResourcePresenter({ model: modelLoader, tool: toolLoader, mcp: mcpLoader })
const resourceTab = ref('agent'), selectedAgentId = ref<number | null>(null), selectedTeamId = ref<number | null>(null)
const resourceTabs = [{ name: 'agent', label: 'Agent 智能体' }, { name: 'team', label: 'Team 团队' }]
const runTabs = [{ name: 'timeline', label: '轨迹' }, { name: 'output', label: '输出' }, { name: 'context', label: '上下文' }]
const runWorkspace = createRunWorkspaceState(), runInput = ref(''), runUseMemory = ref(false)
let runController: AbortController | null = null
const dialogVisible = ref(false), editing = ref<Agent | null>(null), selectedTools = ref<string[]>([]), selectedMcp = ref<string[]>([])
const form = reactive<Agent>({ name: '', description: '', systemPrompt: '', model: '', enabled: 1 })
const teamDialogVisible = ref(false), editingTeam = ref<AgentTeam | null>(null), selectedTeamAgents = ref<string[]>([]), teamMaxSteps = ref('20')
const teamForm = reactive<AgentTeam>({ name: '', description: '', routingMode: 'supervisor', config: { agents: [], max_steps: 20, stop_condition: 'final_answer' } })
const modelOptions = computed(() => models.value.filter(m => m.modelName).map(m => ({ label: m.modelName!, value: m.modelName! })))
const selectedAgent = computed(() => agents.value.find(a => a.id === selectedAgentId.value) ?? null)
const selectedTeam = computed(() => teams.value.find(t => t.id === selectedTeamId.value) ?? null)
const runPanelTitle = computed(() => runWorkspace.snapshot.value.type === 'agent' ? `运行 Agent · ${agents.value.find(a => a.id === runWorkspace.snapshot.value.id)?.name ?? ''}` : `运行 Team · ${teams.value.find(t => t.id === runWorkspace.snapshot.value.id)?.name ?? ''}`)
const OptionStatus = defineComponent({ props: { resource: { type: Object, required: true } }, setup(props) { return () => { const resource = props.resource as typeof optionResources.model; if (resource.loading.value) return h('p', { role: 'status', class: 'mt-1 text-xs text-ink-muted' }, '加载中…'); if (resource.errorMessage.value) return h('div', { role: 'alert', class: 'mt-1 flex items-center gap-2 text-xs text-red-600' }, [h('span', resource.errorMessage.value), h(AppButton, { size: 'sm', variant: 'ghost', onClick: resource.retry }, () => '重试')]); return null } } })

const ResourceWorkspace = defineComponent({ props: { type: { type: String, required: true } }, setup(props) { return () => {
  const isAgent = props.type === 'agent', items = isAgent ? agents.value : teams.value, selected = isAgent ? selectedAgent.value : selectedTeam.value
  const loader = isAgent ? agentLoader : teamLoader, error = loader.error.value, selectedId = isAgent ? selectedAgentId.value : selectedTeamId.value
  return h(SplitWorkspace, { asideOpen: true, asideWidth: 'lg' }, { main: () => h('section', { class: 'relative rounded-panel border border-line bg-surface-raised p-4 shadow-panel' }, [
    loader.loading.value ? h('p', { role: 'status', 'aria-live': 'polite', class: 'py-12 text-center text-sm text-ink-muted' }, '加载中…') : error ? h('div', { role: 'alert', class: 'flex flex-col items-center gap-2 py-12 text-sm text-red-600' }, [h('span', error), h(AppButton, { size: 'sm', variant: 'ghost', onClick: () => loader.load() }, () => '重试')]) : !items.length ? h(AppEmpty, { description: `还没有 ${isAgent ? 'Agent' : 'Team'}`, icon: Bot }) : h('ul', { class: 'space-y-2' }, items.map((item: any) => h('li', { key: item.id }, h('button', { type: 'button', 'aria-pressed': selectedId === item.id, class: `w-full rounded-control border p-4 text-left focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] ${selectedId === item.id ? 'border-primary bg-primary/5' : 'border-line hover:bg-surface'}`, onClick: () => isAgent ? selectedAgentId.value = item.id : selectedTeamId.value = item.id }, [h('span', { class: 'font-semibold text-ink' }, item.name), h('p', { class: 'mt-1 text-sm text-ink-muted' }, item.description || '暂无描述')]))))
  ]), aside: () => selected ? h('section', { class: 'rounded-panel border border-line bg-surface-raised p-5' }, [h('div', { class: 'flex items-center justify-between gap-2' }, [h('h2', { class: 'font-semibold text-ink' }, selected.name), isAgent ? h(AppTag, { variant: (selected as Agent).enabled === 1 ? 'success' : 'info' }, () => (selected as Agent).enabled === 1 ? '启用' : '禁用') : null]), h('p', { class: 'mt-3 text-sm text-ink-muted' }, selected.description || '暂无描述'), h('div', { class: 'mt-5 flex flex-wrap gap-2' }, [h(AppButton, { size: 'sm', variant: 'primary', icon: Play, onClick: () => openRun(props.type as 'agent' | 'team', selected.id!) }, () => '运行'), h(AppButton, { size: 'sm', variant: 'ghost', icon: Pencil, onClick: () => isAgent ? openDialog(selected as Agent) : openTeamDialog(selected as AgentTeam) }, () => '编辑'), h(AppButton, { size: 'sm', variant: 'danger-ghost', icon: Trash2, onClick: () => isAgent ? handleDelete(selected.id!) : handleDeleteTeam(selected.id!) }, () => '删除')])]) : h(AppEmpty, { description: `选择一个 ${isAgent ? 'Agent' : 'Team'} 查看详情` }) })
} } })

onMounted(async () => { await Promise.all([loadResources(), loadOptions()]); selectedAgentId.value ??= agents.value[0]?.id ?? null; selectedTeamId.value ??= teams.value[0]?.id ?? null })
async function loadResources() { await Promise.all([agentLoader.load(), teamLoader.load(), templateLoader.load()]) }
async function loadOptions() { await Promise.all([modelLoader.load(), toolLoader.load(), mcpLoader.load()]) }
function parseNames(value?: string) { try { const parsed = JSON.parse(value || '[]'); return Array.isArray(parsed) ? parsed : [] } catch { return [] } }
function openDialog(row?: Agent) { editing.value = row ?? null; Object.assign(form, row ?? { name: '', description: '', systemPrompt: '', model: '', enabled: 1 }); selectedTools.value = parseNames(row?.tools); selectedMcp.value = parseNames(row?.mcpServers); dialogVisible.value = true }
function resetForm() { editing.value = null; selectedTools.value = []; selectedMcp.value = [] }
async function handleSubmit() { if (!form.name.trim()) return toast.warning('请输入名称'); submitting.value = true; try { const payload: Agent = { name: form.name, description: form.description, systemPrompt: form.systemPrompt, model: form.model, enabled: form.enabled, tools: JSON.stringify(selectedTools.value), mcpServers: JSON.stringify(selectedMcp.value) }; editing.value ? await updateAgent({ ...payload, id: editing.value.id }) : await addAgent(payload); toast.success(editing.value ? '修改成功' : '创建成功'); dialogVisible.value = false; await loadResources() } catch { toast.error('Agent 保存失败') } finally { submitting.value = false } }
async function handleDelete(id: number) { if (await confirm({ title: '删除确认', message: '确定删除该 Agent 吗？', danger: true })) { try { await deleteAgent(id); selectedAgentId.value = null; toast.success('删除成功'); await loadResources() } catch { toast.error('Agent 删除失败') } } }
async function handleImportTemplate(id: number) { try { await importAgentTemplate(id); toast.success('模板已导入'); await loadResources() } catch { toast.error('模板导入失败') } }
const agentLabels = computed(() => Object.fromEntries(agents.value.filter(a => a.id).map(a => [String(a.id), a.name + ' #' + a.id])))
const newTeamConfig = { agents: [], max_steps: 20, stop_condition: 'final_answer' }
function readMembers(row?: AgentTeam | null) {
  if (agentLoader.loading.value || agentLoader.error.value) throw new Error('请先加载成员')
  return teamMembers(row ? row.config : newTeamConfig, Object.keys(agentLabels.value))
}
function openTeamDialog(row?: AgentTeam) {
  try {
    const members = readMembers(row)
    editingTeam.value = row ?? null
    Object.assign(teamForm, row ?? { name: '', description: '', routingMode: 'supervisor', config: newTeamConfig })
    selectedTeamAgents.value = members.ids
    teamMaxSteps.value = members.maxSteps
    teamDialogVisible.value = true
  } catch { toast.warning('团队配置无效或成员未加载完整，请刷新后重试') }
}
function resetTeamForm() { editingTeam.value = null; selectedTeamAgents.value = [] }
async function handleTeamSubmit() {
  if (!teamForm.name.trim()) return toast.warning('请输入团队名称')
  if (!selectedTeamAgents.value.length) return toast.warning('请至少选择一个成员')
  teamSubmitting.value = true
  try {
    const config = readMembers(editingTeam.value).save(selectedTeamAgents.value, teamMaxSteps.value)
    const { name, description, routingMode } = teamForm
    const payload = { name, description, routingMode, config }
    if (editingTeam.value?.id) await updateAgentTeam(editingTeam.value.id, payload)
    else await addAgentTeam(payload)
    toast.success('团队已保存')
    teamDialogVisible.value = false
    await loadResources()
  } catch { toast.error('团队保存失败，请检查成员和配置') }
  finally { teamSubmitting.value = false }
}
async function handleDeleteTeam(id: number) { if (await confirm({ title: '删除确认', message: '确定删除该 Team 吗？', danger: true })) { try { await deleteAgentTeam(id); selectedTeamId.value = null; toast.success('删除成功'); await loadResources() } catch { toast.error('Team 删除失败') } } }
function openRun(type: 'agent' | 'team', id: number) { if (!runWorkspace.running.value) { runInput.value = ''; runUseMemory.value = false } runWorkspace.open(type, id) }
function selectRunTab(tab: string) { runWorkspace.selectTab(tab as RunWorkspaceTab) }
function closeRunPanel() { const result = runWorkspace.close(); if (result === 'background') toast.info('任务继续在后台运行，可再次打开查看进度') }
async function doRun() { const { type, id } = runWorkspace.snapshot.value; if (!runInput.value.trim() || !id || runWorkspace.running.value) return; const token = runWorkspace.beginRun(); const handlers = runWorkspace.handlersFor(token); if (type === 'agent') { runController?.abort(); const controller = new AbortController(); runController = controller; await runAgentStream(id, runInput.value, { ...handlers, onError: (message) => { if (!runWorkspace.isActive(token)) return; handlers.onError(message); controller.abort(); toast.error(`运行失败：${message}`) } }, controller.signal, runUseMemory.value); if (runController === controller) runController = null } else { try { const result = await runAgentTeam(id, runInput.value); if (!runWorkspace.isActive(token)) return; result.steps.forEach(step => handlers.onStep({ type: step.stepType ?? 'step', content: step.output ?? step.errorMsg ?? '' })); handlers.onAnswer(result.output); if (result.status === 'FAILED') handlers.onError(result.errorMsg || 'Team 运行失败'); else handlers.onDone() } catch { if (runWorkspace.isActive(token)) handlers.onError('Team 运行失败') } } }
onBeforeUnmount(() => runController?.abort())
</script>

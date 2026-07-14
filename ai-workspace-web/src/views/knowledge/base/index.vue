<template>
  <PageShell gap="lg">
    <PageHeader title="知识资源工作区" description="在同一视图中选择知识库、检查文档处理状态并进入完整文档管理。" :icon="BookOpen">
      <template #actions><AppButton variant="primary" :icon="Plus" @click="openCreateDialog">新建知识库</AppButton></template>
    </PageHeader>

    <StatStrip>
      <MetricCard label="知识库" :value="knowledgeBases.length" hint="当前用户可访问" :icon="Library" />
      <MetricCard label="最近文档样本" :value="selectedSummary.total" hint="最近 10 篇" :icon="Files" />
      <MetricCard label="样本索引就绪" :value="selectedSummary.ready" :hint="`${selectedSummary.progress}% 样本已完成`" :icon="CircleCheckBig" />
      <MetricCard label="样本待处理 / 失败" :value="`${selectedSummary.processing} / ${selectedSummary.failed}`" hint="最近 10 篇状态" :icon="Clock3" />
    </StatStrip>

    <PageToolbar>
      <AppInput v-model="keyword" placeholder="搜索知识库名称或描述" class="w-full sm:w-80" />
      <span class="text-sm text-ink-muted">选择知识库即可预览文档状态</span>
      <template #actions><AppButton :icon="RefreshCcw" :loading="loading" @click="loadList">刷新</AppButton></template>
    </PageToolbar>

    <SplitWorkspace aside-width="md">
      <template #main>
        <ContentSection title="知识库与文档" description="减少列表到详情的往返，文档状态在选择后直接呈现。">
          <div v-if="filteredKnowledgeBases.length" class="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            <ResourceCard v-for="kb in filteredKnowledgeBases" :key="kb.id" :title="kb.kbName" :description="kb.description || '暂无描述'" :icon="BookOpen" :class="selectedKb?.id === kb.id ? 'ring-2 ring-accent' : ''">
              <template #meta><span>{{ kb.documentCount ?? '—' }} 个文档</span><span>{{ formatDate(kb.createTime) }}</span></template>
              <template #actions>
                <AppButton size="sm" variant="primary" :icon="ScanSearch" :aria-label="getKnowledgeBaseSelectionLabel(kb.kbName)" :aria-pressed="selectedKb?.id === kb.id" @click="selectKnowledgeBase(kb)">{{ selectedKb?.id === kb.id ? '已选择 · 查看文档' : '选择查看文档' }}</AppButton>
                <AppButton size="sm" :icon="FileText" @click.stop="goDocuments(kb)">管理文档</AppButton>
                <AppButton size="sm" :icon="Pencil" @click.stop="openEditDialog(kb)">编辑</AppButton>
                <AppButton size="sm" variant="danger-ghost" :icon="Trash2" @click.stop="handleDelete(kb.id)">删除</AppButton>
              </template>
            </ResourceCard>
          </div>
          <div v-if="listError" class="py-8 text-center"><p class="text-sm text-danger">{{ listError }}</p><AppButton class="mt-3" :icon="RefreshCcw" @click="loadList">重试加载</AppButton></div>
          <AppEmpty v-else-if="!loading && !filteredKnowledgeBases.length" class="py-16" :description="keyword ? '没有匹配的知识库' : '暂无知识库'" :icon="BookOpen" />
          <AppLoading v-if="loading" overlay />

          <div v-if="selectedKb" class="mt-6">
            <div v-if="previewError" class="mb-4 rounded-panel border border-danger/30 p-4 text-sm text-danger">{{ previewError }}<AppButton class="ml-3" size="sm" @click="selectKnowledgeBase(selectedKb)">重试</AppButton></div>
            <AppTable v-else :columns="previewColumns" :data="selectedDocuments" :loading="documentsLoading" empty-text="当前知识库暂无文档">
              <template #cell-status="{ row }"><AppTag :variant="tagVariant(row.status)">{{ mapDocumentStatus(row.status).label }}</AppTag></template>
              <template #cell-createTime="{ row }">{{ formatDate(row.createTime) }}</template>
            </AppTable>
          </div>
        </ContentSection>
      </template>
      <template #aside>
        <ContentSection title="所选知识库" description="摘要与索引健康度">
          <AppEmpty v-if="!selectedKb" description="选择一个知识库查看详情" :icon="PanelRight" />
          <AppCard v-else class="space-y-4">
            <div><p class="text-xs text-ink-muted">知识库</p><p class="mt-1 font-semibold text-ink">{{ selectedKb.kbName }}</p></div>
            <p class="text-sm leading-6 text-ink-muted">{{ selectedKb.description || '暂无描述' }}</p>
            <div class="grid grid-cols-2 gap-3 text-sm"><div><span class="text-ink-muted">索引进度</span><p class="font-semibold text-ink">{{ selectedSummary.progress }}%</p></div><div><span class="text-ink-muted">失败</span><p class="font-semibold text-ink">{{ selectedSummary.failed }}</p></div></div>
            <AppButton class="w-full" variant="primary" :icon="ArrowRight" @click="goDocuments(selectedKb)">打开文档工作区</AppButton>
          </AppCard>
        </ContentSection>
      </template>
    </SplitWorkspace>

    <AppDialog v-model="dialogVisible" :title="editingKb ? '编辑知识库' : '新建知识库'" width="480px" @close="resetForm">
      <AppFormItem label="名称" required><AppInput v-model="form.kbName" /></AppFormItem>
      <AppFormItem label="描述"><AppTextarea v-model="form.description" :rows="3" /></AppFormItem>
      <template #footer><AppButton @click="dialogVisible = false">取消</AppButton><AppButton variant="primary" :loading="submitting" @click="handleSubmit">确认</AppButton></template>
    </AppDialog>
  </PageShell>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { ArrowRight, BookOpen, CircleCheckBig, Clock3, Files, FileText, Library, PanelRight, Pencil, Plus, RefreshCcw, ScanSearch, Trash2 } from 'lucide-vue-next'
import type { KbDocument, KnowledgeBase } from '@/types'
import { createKnowledgeBase, deleteKnowledgeBase, listDocuments, listKnowledgeBases, updateKnowledgeBase } from '@/api/kb'
import { AppButton, AppCard, AppDialog, AppEmpty, AppFormItem, AppInput, AppLoading, AppTable, AppTag, AppTextarea, ContentSection, MetricCard, PageHeader, PageShell, PageToolbar, ResourceCard, SplitWorkspace, StatStrip, confirm, toast, type TableColumn } from '@/components/ui'
import { getKnowledgeBaseSelectionLabel, mapDocumentStatus, resolveKnowledgeDocumentTarget, summarizeDocumentStatuses } from '../workspace'

const router = useRouter()
const loading = ref(false), documentsLoading = ref(false), submitting = ref(false), dialogVisible = ref(false)
const listError = ref(''), previewError = ref('')
let previewRequestSequence = 0
let listRequestSequence = 0
const knowledgeBases = ref<KnowledgeBase[]>([]), selectedDocuments = ref<KbDocument[]>([]), selectedKb = ref<KnowledgeBase | null>(null), editingKb = ref<KnowledgeBase | null>(null), keyword = ref('')
const form = reactive({ kbName: '', description: '' })
const previewColumns: TableColumn[] = [{ key: 'fileName', label: '文档' }, { key: 'status', label: '索引状态', width: '120px' }, { key: 'createTime', label: '上传时间', width: '150px' }]
const filteredKnowledgeBases = computed(() => { const q = keyword.value.trim().toLowerCase(); return q ? knowledgeBases.value.filter(kb => [kb.kbName, kb.description || ''].some(v => v.toLowerCase().includes(q))) : knowledgeBases.value })
const selectedSummary = computed(() => summarizeDocumentStatuses(selectedDocuments.value))
const tagVariant = (status: string) => { const tone = mapDocumentStatus(status).tone; return tone === 'neutral' ? 'default' : tone }
const formatDate = (date: string) => date ? new Date(date).toLocaleDateString('zh-CN') : '—'
onMounted(loadList)
async function loadList() { const requestSequence = ++listRequestSequence; loading.value = true; listError.value = ''; try { const result = await listKnowledgeBases(); if (requestSequence !== listRequestSequence) return; knowledgeBases.value = result; if (selectedKb.value) { const refreshedSelection = result.find(kb => kb.id === selectedKb.value?.id) || null; selectedKb.value = refreshedSelection; if (!refreshedSelection) { ++previewRequestSequence; selectedDocuments.value = []; previewError.value = ''; documentsLoading.value = false } } } catch { if (requestSequence === listRequestSequence) listError.value = '知识库加载失败'; } finally { if (requestSequence === listRequestSequence) loading.value = false } }
async function selectKnowledgeBase(kb: KnowledgeBase) { const requestSequence = ++previewRequestSequence; selectedKb.value = kb; selectedDocuments.value = []; previewError.value = ''; documentsLoading.value = true; try { const result = await listDocuments({ kbId: kb.id, page: 1, size: 10 }); if (requestSequence === previewRequestSequence) selectedDocuments.value = result.records } catch { if (requestSequence === previewRequestSequence) previewError.value = '文档预览加载失败' } finally { if (requestSequence === previewRequestSequence) documentsLoading.value = false } }
function openCreateDialog() { editingKb.value = null; dialogVisible.value = true }
function openEditDialog(kb: KnowledgeBase) { editingKb.value = kb; Object.assign(form, { kbName: kb.kbName, description: kb.description || '' }); dialogVisible.value = true }
function resetForm() { Object.assign(form, { kbName: '', description: '' }); editingKb.value = null }
async function handleSubmit() { if (!form.kbName.trim()) return toast.warning('请输入知识库名称'); submitting.value = true; try { editingKb.value ? await updateKnowledgeBase({ ...editingKb.value, ...form }) : await createKnowledgeBase(form); toast.success(editingKb.value ? '修改成功' : '创建成功'); dialogVisible.value = false; await loadList() } finally { submitting.value = false } }
async function handleDelete(id: number) { if (!await confirm({ title: '删除确认', message: '确定删除该知识库吗？相关文档、向量与关键词索引将一并清理。', confirmText: '确定删除', danger: true })) return; try { await deleteKnowledgeBase(id); if (selectedKb.value?.id === id) { ++previewRequestSequence; selectedKb.value = null; selectedDocuments.value = []; previewError.value = ''; documentsLoading.value = false }; toast.success('删除成功'); await loadList() } catch { toast.error('删除失败') } }
function goDocuments(kb: KnowledgeBase) { router.push(resolveKnowledgeDocumentTarget(kb)) }
</script>

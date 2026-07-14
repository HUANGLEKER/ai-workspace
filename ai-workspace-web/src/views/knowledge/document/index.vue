<template>
  <PageShell gap="lg">
    <PageHeader title="文档与索引工作区" :description="kbName ? `知识库：${kbName}` : '管理上传、处理进度与索引状态'" :icon="Files">
      <template #actions>
        <AppButton :icon="ArrowLeft" @click="router.push('/knowledge/base')">返回知识库</AppButton>
        <AppTooltip content="重新处理当前知识库的所有文档"><AppButton :icon="RefreshCw" :disabled="!kbId" @click="handleRebuild">重建全部文档</AppButton></AppTooltip>
      </template>
    </PageHeader>

    <StatStrip>
      <MetricCard label="本页文档" :value="summary.total" :hint="`全部共 ${total} 篇`" :icon="Files" />
      <MetricCard label="本页索引就绪" :value="summary.ready" :hint="`${summary.progress}% 本页已完成`" :icon="CircleCheckBig" />
      <MetricCard label="本页处理中" :value="summary.processing" hint="等待或正在构建" :icon="LoaderCircle" />
      <MetricCard label="本页处理失败" :value="summary.failed" hint="需重建全部文档" :icon="TriangleAlert" />
    </StatStrip>

    <ContentSection v-if="kbId" title="上传资料" description="上传后直接留在当前页面查看异步处理进度，无需进入中间页。">
      <AppCard class="flex flex-wrap items-center justify-between gap-4">
        <div><p class="font-medium text-ink">添加知识资料</p><p class="mt-1 text-sm text-ink-muted">支持 PDF、Word、Excel、TXT、Markdown 与图片，单文件不超过 50MB。</p></div>
        <AppUpload action="/api/document/upload" :data="{ kbId }" multiple accept=".pdf,.doc,.docx,.txt,.md,.xls,.xlsx,.png,.jpg,.jpeg,.bmp,.tif,.tiff,.webp" :before-upload="beforeUpload" @success="onUploadSuccess" @error="onUploadError">
          <AppButton variant="primary" :icon="Upload">上传文档</AppButton>
        </AppUpload>
      </AppCard>
    </ContentSection>

    <ContentSection title="处理进度" description="筛选仅作用于当前页；分页总数仍为知识库全部文档。">
      <PageToolbar>
        <AppInput v-model="keyword" placeholder="搜索文件名" class="w-full sm:w-72" />
        <AppSelect v-model="statusFilter" :options="statusOptions" class="w-full sm:w-40" />
        <template #actions><AppButton :icon="RefreshCw" :loading="loading" @click="loadDocuments">刷新状态</AppButton></template>
      </PageToolbar>
      <div v-if="pageError" class="mb-4 rounded-panel border border-danger/30 p-4 text-sm text-danger">{{ pageError }}<AppButton class="ml-3" size="sm" :icon="RefreshCw" @click="loadDocuments">重试加载</AppButton></div>
      <div v-else-if="!kbId" class="rounded-panel border border-line p-8 text-center text-sm text-ink-muted">未指定有效知识库，请返回知识库工作区重新选择。</div>
      <AppTable v-else :columns="columns" :data="filteredDocuments" :loading="loading" empty-text="当前页暂无匹配文档">
        <template #cell-fileType="{ row }"><AppTag variant="info">{{ row.fileType?.toUpperCase() || '—' }}</AppTag></template>
        <template #cell-fileSize="{ row }">{{ formatSize(row.fileSize) }}</template>
        <template #cell-status="{ row }"><AppTag :variant="tagVariant(row.status)">{{ mapDocumentStatus(row.status).label }}</AppTag></template>
        <template #cell-createTime="{ row }">{{ formatDate(row.createTime) }}</template>
        <template #cell-actions="{ row }">
          <AppButton size="sm" variant="danger-ghost" :icon="Trash2" @click="handleDelete(row.id)">删除</AppButton>
        </template>
      </AppTable>
      <AppPagination v-if="total > 0" v-model:page="page" v-model:size="pageSize" :total="total" class="mt-4" @change="loadDocuments" />
    </ContentSection>
  </PageShell>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ArrowLeft, CircleCheckBig, Files, LoaderCircle, RefreshCw, Trash2, TriangleAlert, Upload } from 'lucide-vue-next'
import type { KbDocument } from '@/types'
import { deleteDocument, listDocuments, rebuildRag } from '@/api/kb'
import { AppButton, AppCard, AppInput, AppPagination, AppSelect, AppTable, AppTag, AppTooltip, AppUpload, ContentSection, MetricCard, PageHeader, PageShell, PageToolbar, StatStrip, confirm, toast, type TableColumn } from '@/components/ui'
import { KNOWLEDGE_REBUILD_CONFIRMATION, hasSupportedDocumentExtension, mapDocumentStatus, summarizeDocumentStatuses } from '../workspace'

const route = useRoute(), router = useRouter()
const kbId = computed(() => {
  const value = Number(route.query.kbId)
  return Number.isSafeInteger(value) && value > 0 ? value : 0
})
const kbName = computed(() => typeof route.query.kbName === 'string' ? route.query.kbName : '')
const loading = ref(false), documents = ref<KbDocument[]>([]), page = ref(1), pageSize = ref(10), total = ref(0), keyword = ref(''), statusFilter = ref('ALL')
const pageError = ref('')
let documentRequestSequence = 0
const statusOptions = [{ label: '全部状态', value: 'ALL' }, { label: '等待处理', value: 'PENDING' }, { label: '处理中', value: 'PROCESSING' }, { label: '已完成', value: 'DONE' }, { label: '处理失败', value: 'FAILED' }]
const columns: TableColumn[] = [{ key: 'fileName', label: '文件名' }, { key: 'fileType', label: '类型', width: '80px', align: 'center' }, { key: 'fileSize', label: '大小', width: '100px', align: 'right' }, { key: 'status', label: '处理状态', width: '120px', align: 'center' }, { key: 'createTime', label: '上传时间', width: '170px', align: 'center' }, { key: 'actions', label: '操作', width: '170px', align: 'center' }]
const summary = computed(() => summarizeDocumentStatuses(documents.value))
const filteredDocuments = computed(() => { const q = keyword.value.trim().toLowerCase(); return documents.value.filter(document => (!q || document.fileName.toLowerCase().includes(q)) && (statusFilter.value === 'ALL' || document.status === statusFilter.value)) })
const tagVariant = (status: string) => { const tone = mapDocumentStatus(status).tone; return tone === 'neutral' ? 'default' : tone }
watch(() => [route.query.kbId, route.query.kbName], () => { ++documentRequestSequence; page.value = 1; keyword.value = ''; statusFilter.value = 'ALL'; documents.value = []; total.value = 0; pageError.value = ''; if (kbId.value) loadDocuments() }, { immediate: true })
async function loadDocuments() { const currentKbId = kbId.value; if (!currentKbId) return; const requestSequence = ++documentRequestSequence; loading.value = true; pageError.value = ''; try { const result = await listDocuments({ kbId: currentKbId, page: page.value, size: pageSize.value }); if (requestSequence === documentRequestSequence) { documents.value = result.records; total.value = result.total } } catch { if (requestSequence === documentRequestSequence) pageError.value = '文档加载失败' } finally { if (requestSequence === documentRequestSequence) loading.value = false } }
function beforeUpload(file: File) { if (!kbId.value) { toast.warning('未指定有效知识库，无法上传'); return false } const allowed = ['application/pdf','application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','image/png','image/jpeg','image/bmp','image/tiff','image/webp','text/plain','text/markdown']; if (!allowed.includes(file.type) && !hasSupportedDocumentExtension(file.name)) { toast.warning('仅支持 PDF、Word、Excel、TXT、Markdown、图片格式'); return false } if (file.size > 50 * 1024 * 1024) { toast.warning('文件大小不能超过 50MB'); return false } return true }
function onUploadSuccess() { toast.success('上传成功，正在处理...'); loadDocuments() }
function onUploadError() { toast.error('上传失败，请重试') }
async function handleDelete(id: number) {
  const operationKbId = kbId.value
  if (!operationKbId || !documents.value.some(document => document.id === id)) return
  if (!await confirm({ title: '删除确认', message: '确定删除该文档吗？向量与关键词索引也将清理。', confirmText: '确定删除', danger: true })) return
  if (kbId.value !== operationKbId || !documents.value.some(document => document.id === id)) { toast.warning('知识库已切换，操作已取消'); return }
  try { await deleteDocument(id); toast.success('删除成功'); await loadDocuments() } catch { toast.error('删除失败') }
}
async function handleRebuild() {
  const operationKbId = kbId.value
  if (!operationKbId) return
  if (!await confirm({ ...KNOWLEDGE_REBUILD_CONFIRMATION, danger: true })) return
  if (kbId.value !== operationKbId) { toast.warning('知识库已切换，操作已取消'); return }
  try { await rebuildRag(operationKbId); toast.success('已提交全部文档重建任务'); await loadDocuments() } catch { toast.error('提交失败') }
}
const formatSize = (bytes: number) => !bytes ? '—' : bytes < 1024 ? `${bytes} B` : bytes < 1048576 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1048576).toFixed(1)} MB`
const formatDate = (date: string) => date ? new Date(date).toLocaleString('zh-CN', { hour12: false }).replace(/\//g, '-') : '—'
</script>

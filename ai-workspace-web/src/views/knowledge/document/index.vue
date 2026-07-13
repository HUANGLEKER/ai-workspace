<template>
  <PageShell gap="lg">
    <PageHeader title="文档与索引工作区" :description="kbName ? `知识库：${kbName}` : '管理上传、处理进度与索引状态'" :icon="Files">
      <template #actions>
        <AppButton :icon="ArrowLeft" @click="router.push('/knowledge/base')">返回知识库</AppButton>
        <AppTooltip content="重建 RAG 索引"><AppButton :icon="RefreshCw" @click="handleRebuild">重建索引</AppButton></AppTooltip>
      </template>
    </PageHeader>

    <StatStrip>
      <MetricCard label="全部文档" :value="summary.total" :icon="Files" />
      <MetricCard label="索引就绪" :value="summary.ready" :hint="`${summary.progress}% 已完成`" :icon="CircleCheckBig" />
      <MetricCard label="处理中" :value="summary.processing" hint="等待或正在构建" :icon="LoaderCircle" />
      <MetricCard label="处理失败" :value="summary.failed" hint="可重试索引任务" :icon="TriangleAlert" />
    </StatStrip>

    <ContentSection title="上传资料" description="上传后直接留在当前页面查看异步处理进度，无需进入中间页。">
      <AppCard class="flex flex-wrap items-center justify-between gap-4">
        <div><p class="font-medium text-ink">添加知识资料</p><p class="mt-1 text-sm text-ink-muted">支持 PDF、Word、Excel、TXT、Markdown 与图片，单文件不超过 50MB。</p></div>
        <AppUpload action="/api/document/upload" :data="{ kbId }" multiple accept=".pdf,.doc,.docx,.txt,.md,.xls,.xlsx,.png,.jpg,.jpeg,.bmp,.tif,.tiff,.webp" :before-upload="beforeUpload" @success="onUploadSuccess" @error="onUploadError">
          <AppButton variant="primary" :icon="Upload">上传文档</AppButton>
        </AppUpload>
      </AppCard>
    </ContentSection>

    <ContentSection title="处理进度" description="筛选文档并处理失败任务。">
      <PageToolbar>
        <AppInput v-model="keyword" placeholder="搜索文件名" class="w-full sm:w-72" />
        <AppSelect v-model="statusFilter" :options="statusOptions" class="w-full sm:w-40" />
        <template #actions><AppButton :icon="RefreshCw" :loading="loading" @click="loadDocuments">刷新状态</AppButton></template>
      </PageToolbar>
      <AppTable :columns="columns" :data="filteredDocuments" :loading="loading" empty-text="暂无匹配文档">
        <template #cell-fileType="{ row }"><AppTag variant="info">{{ row.fileType?.toUpperCase() || '—' }}</AppTag></template>
        <template #cell-fileSize="{ row }">{{ formatSize(row.fileSize) }}</template>
        <template #cell-status="{ row }"><AppTag :variant="tagVariant(row.status)">{{ mapDocumentStatus(row.status).label }}</AppTag></template>
        <template #cell-createTime="{ row }">{{ formatDate(row.createTime) }}</template>
        <template #cell-actions="{ row }">
          <div class="flex justify-center gap-1"><AppButton v-if="mapDocumentStatus(row.status).retryable" size="sm" :icon="RotateCcw" @click="retryFailedDocument">重试</AppButton><AppButton size="sm" variant="danger-ghost" :icon="Trash2" @click="handleDelete(row.id)">删除</AppButton></div>
        </template>
      </AppTable>
      <AppPagination v-if="total > 0" v-model:page="page" v-model:size="pageSize" :total="total" class="mt-4" @change="loadDocuments" />
    </ContentSection>
  </PageShell>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ArrowLeft, CircleCheckBig, Files, LoaderCircle, RefreshCw, RotateCcw, Trash2, TriangleAlert, Upload } from 'lucide-vue-next'
import type { KbDocument } from '@/types'
import { deleteDocument, listDocuments, rebuildRag } from '@/api/kb'
import { AppButton, AppCard, AppInput, AppPagination, AppSelect, AppTable, AppTag, AppTooltip, AppUpload, ContentSection, MetricCard, PageHeader, PageShell, PageToolbar, StatStrip, confirm, toast, type TableColumn } from '@/components/ui'
import { mapDocumentStatus, summarizeDocumentStatuses } from '../workspace'

const route = useRoute(), router = useRouter()
const kbId = Number(route.query.kbId), kbName = typeof route.query.kbName === 'string' ? route.query.kbName : ''
const loading = ref(false), documents = ref<KbDocument[]>([]), page = ref(1), pageSize = ref(10), total = ref(0), keyword = ref(''), statusFilter = ref('')
const statusOptions = [{ label: '全部状态', value: '' }, { label: '等待处理', value: 'PENDING' }, { label: '处理中', value: 'PROCESSING' }, { label: '已完成', value: 'DONE' }, { label: '处理失败', value: 'FAILED' }]
const columns: TableColumn[] = [{ key: 'fileName', label: '文件名' }, { key: 'fileType', label: '类型', width: '80px', align: 'center' }, { key: 'fileSize', label: '大小', width: '100px', align: 'right' }, { key: 'status', label: '处理状态', width: '120px', align: 'center' }, { key: 'createTime', label: '上传时间', width: '170px', align: 'center' }, { key: 'actions', label: '操作', width: '170px', align: 'center' }]
const summary = computed(() => summarizeDocumentStatuses(documents.value))
const filteredDocuments = computed(() => { const q = keyword.value.trim().toLowerCase(); return documents.value.filter(document => (!q || document.fileName.toLowerCase().includes(q)) && (!statusFilter.value || document.status === statusFilter.value)) })
const tagVariant = (status: string) => { const tone = mapDocumentStatus(status).tone; return tone === 'neutral' ? 'default' : tone }
onMounted(() => { if (!kbId) { toast.warning('未指定知识库，已返回知识库工作区'); router.replace('/knowledge/base') } else loadDocuments() })
async function loadDocuments() { if (!kbId) return; loading.value = true; try { const result = await listDocuments({ kbId, page: page.value, size: pageSize.value }); documents.value = result.records; total.value = result.total } catch { documents.value = [] } finally { loading.value = false } }
function beforeUpload(file: File) { const allowed = ['application/pdf','application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','image/png','image/jpeg','image/bmp','image/tiff','image/webp','text/plain','text/markdown']; const extOk = /\.(md|xls|xlsx|png|jpg|jpeg|bmp|tif|tiff|webp)$/i.test(file.name); if (!allowed.includes(file.type) && !extOk) { toast.warning('仅支持 PDF、Word、Excel、TXT、Markdown、图片格式'); return false } if (file.size > 50 * 1024 * 1024) { toast.warning('文件大小不能超过 50MB'); return false } return true }
function onUploadSuccess() { toast.success('上传成功，正在处理...'); loadDocuments() }
function onUploadError() { toast.error('上传失败，请重试') }
async function handleDelete(id: number) { if (!await confirm({ title: '删除确认', message: '确定删除该文档吗？向量与关键词索引也将清理。', confirmText: '确定删除', danger: true })) return; try { await deleteDocument(id); toast.success('删除成功'); await loadDocuments() } catch { toast.error('删除失败') } }
async function handleRebuild() { if (!kbId || !await confirm({ title: '重建索引', message: '将重新处理所有文档，确认继续？', confirmText: '确认重建', danger: true })) return; try { await rebuildRag(kbId); toast.success('已提交重建任务'); await loadDocuments() } catch { toast.error('提交失败') } }
async function retryFailedDocument() { await handleRebuild() }
const formatSize = (bytes: number) => !bytes ? '—' : bytes < 1024 ? `${bytes} B` : bytes < 1048576 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1048576).toFixed(1)} MB`
const formatDate = (date: string) => date ? new Date(date).toLocaleString('zh-CN', { hour12: false }).replace(/\//g, '-') : '—'
</script>

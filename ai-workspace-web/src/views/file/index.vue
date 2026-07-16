<template>
  <PageShell max-width="wide">
    <PageHeader title="文件资源中心" description="集中管理当前账号上传的文件，并通过临时签名地址安全下载" :icon="FolderOpen">
      <template #actions>
        <AppUpload action="/api/file/upload" multiple @success="onUploadSuccess" @error="onUploadError" />
      </template>
    </PageHeader>

    <StatStrip>
      <MetricCard label="当前结果" :value="total" hint="匹配当前搜索条件" :icon="Files" />
      <MetricCard label="当前页" :value="`${page} / ${pageCount}`" hint="删除后自动收敛" :icon="List" />
      <MetricCard label="本页文件" :value="files.length" hint="按上传时间展示" :icon="FileStack" />
      <MetricCard label="本页容量" :value="formatSize(pageBytes)" hint="仅统计当前页" :icon="HardDrive" />
    </StatStrip>

    <PageToolbar>
      <AppSearch v-model="searchName" placeholder="搜索文件名..." class="w-full sm:!w-72" @update:model-value="handleSearch" />
      <template #actions>
        <AppButton :icon="RefreshCw" :loading="loading" @click="loadFiles">刷新</AppButton>
      </template>
    </PageToolbar>

    <ContentSection title="文件列表" description="下载链接按次获取且不会保存到页面状态">
      <template #actions><span class="text-sm text-ink-muted">上传人：{{ uploaderName }}</span></template>

      <div v-if="loadError" class="rounded-panel border border-danger/30 bg-danger-soft p-6 text-center" role="alert">
        <p class="font-medium text-danger">文件列表加载失败</p>
        <p class="mt-1 text-sm text-ink-muted">请检查网络连接后重试。</p>
        <AppButton class="mt-4" :icon="RefreshCw" @click="loadFiles">重试</AppButton>
      </div>

      <AppCard v-else class="overflow-hidden">
        <div class="overflow-x-auto" tabindex="0" aria-label="文件资源表格，可横向滚动">
          <div class="min-w-[820px]">
            <AppTable :columns="columns" :data="files" :loading="loading">
              <template #cell-fileName="{ row }">
                <div class="flex items-center gap-2">
                  <component :is="fileIcon(row.fileType)" class="h-4.5 w-4.5 shrink-0 text-ink-muted" />
                  <span class="break-words">{{ row.fileName }}</span>
                </div>
              </template>
              <template #cell-fileType="{ row }"><AppTag variant="info">{{ row.fileType?.toUpperCase() || '—' }}</AppTag></template>
              <template #cell-fileSize="{ row }">{{ formatSize(row.fileSize) }}</template>
              <template #cell-uploadBy>{{ uploaderName }}</template>
              <template #cell-createTime="{ row }">{{ formatDate(row.createTime) }}</template>
              <template #cell-actions="{ row }">
                <div class="flex justify-center gap-1">
                  <AppButton size="sm" variant="ghost" :icon="Download" :loading="downloading.has(row.id)" :disabled="deleting.has(row.id)" @click="handleDownload(row)">下载</AppButton>
                  <AppButton size="sm" variant="danger-ghost" :icon="Trash2" :loading="deleting.has(row.id)" :disabled="downloading.has(row.id)" @click="handleDelete(row.id)">删除</AppButton>
                </div>
              </template>
            </AppTable>
          </div>
        </div>
        <div v-if="!loading && files.length === 0" class="px-6 py-12 text-center">
          <FolderOpen class="mx-auto h-8 w-8 text-ink-muted" />
          <p class="mt-3 font-medium text-ink">暂无文件</p>
          <p class="mt-1 text-sm text-ink-muted">上传文件或调整搜索关键词。</p>
        </div>
        <AppPagination v-if="total > 0" v-model:page="page" v-model:size="pageSize" :total="total" class="border-t border-line p-4" @change="loadFiles" />
      </AppCard>
    </ContentSection>
  </PageShell>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { Archive, Download, File as FileIcon, Files, FileStack, FileText, FolderOpen, HardDrive, Headphones, Image, List, RefreshCw, Trash2, Video } from 'lucide-vue-next'
import type { FileInfo } from '@/types'
import { deleteFile, getFileUrl, listFiles } from '@/api/file'
import { useAuthStore } from '@/stores/auth'
import {
  AppButton, AppCard, AppPagination, AppSearch, AppTable, AppTag, AppUpload,
  ContentSection, MetricCard, PageHeader, PageShell, PageToolbar, StatStrip,
  confirm, toast, type TableColumn
} from '@/components/ui'
import {
  closeDownloadTarget, convergeFilePage, createFileWorkspaceState, navigateSignedDownload,
  openDownloadTarget, settleFileMutation, type DownloadTarget
} from './workspace'

const authStore = useAuthStore()
const workspace = createFileWorkspaceState()
const uploaderName = computed(() => authStore.userInfo?.nickname || authStore.userInfo?.username || '我')
const loading = ref(false)
const loadError = ref(false)
const files = ref<FileInfo[]>([])
const page = ref(1)
const pageSize = ref(10)
const total = ref(0)
const searchName = ref('')
const deleting = reactive(new Set<number>())
const downloading = reactive(new Set<number>())
const downloadTargets = new Set<DownloadTarget>()
const pageCount = computed(() => Math.max(1, Math.ceil(total.value / pageSize.value)))
const pageBytes = computed(() => files.value.reduce((sum, item) => sum + (item.fileSize || 0), 0))
let searchTimer: ReturnType<typeof setTimeout> | undefined
let deleteBusy = false

const columns: TableColumn[] = [
  { key: 'fileName', label: '文件名' }, { key: 'fileType', label: '类型', width: '90px', align: 'center' },
  { key: 'fileSize', label: '大小', width: '100px', align: 'right' }, { key: 'uploadBy', label: '上传人', width: '110px', align: 'center' },
  { key: 'createTime', label: '上传时间', width: '170px', align: 'center' }, { key: 'actions', label: '操作', width: '170px', align: 'center' }
]

onMounted(loadFiles)
onBeforeUnmount(() => {
  if (searchTimer) clearTimeout(searchTimer)
  workspace.dispose()
  downloadTargets.forEach(closeDownloadTarget)
  downloadTargets.clear()
})

async function loadFiles() {
  const ticket = workspace.issueListRequest()
  loading.value = true
  loadError.value = false
  try {
    const res = await listFiles({ page: page.value, size: pageSize.value, fileName: searchName.value.trim() || undefined })
    if (!workspace.acceptListRequest(ticket)) return
    files.value = res.records
    total.value = res.total
  } catch {
    if (!workspace.acceptListRequest(ticket)) return
    loadError.value = true
  } finally {
    if (workspace.acceptListRequest(ticket)) loading.value = false
  }
}

function handleSearch() {
  if (searchTimer) clearTimeout(searchTimer)
  searchTimer = setTimeout(() => { page.value = 1; void loadFiles() }, 400)
}

function onUploadSuccess() { toast.success('上传成功'); page.value = 1; void loadFiles() }
function onUploadError() { toast.error('上传失败，请重试') }

async function handleDelete(id: number) {
  if (deleteBusy) return
  deleteBusy = true
  const ticket = workspace.issueLifecycleTicket()
  const ok = await confirm({ title: '删除确认', message: '确定删除该文件吗？此操作不可撤销。', confirmText: '确定删除', danger: true })
  if (!workspace.isActive(ticket)) return
  if (!ok) { deleteBusy = false; return }
  deleting.add(id)
  const succeeded = await settleFileMutation(() => deleteFile(id))
  if (!workspace.isActive(ticket)) return
  deleting.delete(id)
  deleteBusy = false
  if (!succeeded) { toast.error('删除失败，请重试'); return }
  toast.success('删除成功')
  page.value = convergeFilePage(page.value, pageSize.value, Math.max(0, total.value - 1))
  await loadFiles()
}

async function handleDownload(file: FileInfo) {
  if (downloading.has(file.id)) return
  const target = openDownloadTarget(window.open.bind(window))
  if (!target) { toast.error('下载失败，请重试'); return }
  const ticket = workspace.issueLifecycleTicket()
  downloadTargets.add(target)
  downloading.add(file.id)
  try {
    const url = await getFileUrl(file.id)
    if (!workspace.isActive(ticket)) { closeDownloadTarget(target); return }
    if (!navigateSignedDownload(target, url)) throw new Error('download unavailable')
    downloadTargets.delete(target)
  } catch {
    closeDownloadTarget(target)
    downloadTargets.delete(target)
    if (!workspace.isActive(ticket)) return
    toast.error('下载失败，请重试')
  } finally {
    if (workspace.isActive(ticket)) downloading.delete(file.id)
  }
}

function fileIcon(type: string) {
  const value = (type || '').toLowerCase()
  if (['pdf', 'doc', 'docx', 'txt', 'md', 'xls', 'xlsx', 'ppt', 'pptx', 'csv', 'json'].includes(value)) return FileText
  if (['jpg', 'jpeg', 'png', 'gif', 'webp'].includes(value)) return Image
  if (['mp4', 'avi', 'mov'].includes(value)) return Video
  if (['mp3', 'wav'].includes(value)) return Headphones
  if (['zip', 'rar', '7z'].includes(value)) return Archive
  return FileIcon
}

function formatSize(bytes: number) {
  if (!bytes) return '—'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}
function formatDate(value: string) { return value ? new Date(value).toLocaleString('zh-CN', { hour12: false }).replace(/\//g, '-') : '—' }
</script>

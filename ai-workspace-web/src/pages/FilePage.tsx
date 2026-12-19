import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ColumnDef } from '@tanstack/react-table'
import { Download, FileUp, Loader2, Search, Trash2, Upload } from 'lucide-react'
import { useCallback, useMemo, useRef, useState } from 'react'
import { deleteFile, getFileUrl, listFiles } from '@/api/file'
import request from '@/api/request'
import {
  Badge,
  Button,
  ConfirmDialog,
  DataTable,
  Input,
  PageHeader,
  PageShell,
  PageToolbar,
  Tooltip,
  toast,
} from '@/components/ui'
import { useDebouncedValue } from '@/hooks/useDebouncedValue'
import { cn } from '@/lib/cn'
import type { FileInfo } from '@/types'
import { formatFileSize, formatTime, getErrorMessage } from '@/utils/format'

function getFileTypeLabel(file: FileInfo): string {
  const fromName = file.fileName?.includes('.') ? file.fileName.split('.').pop() : ''
  const raw = (fromName || file.fileType || '').trim()
  if (!raw) return '文件'
  const cleaned = raw.includes('/') ? (raw.split('/').pop() ?? raw) : raw
  return cleaned.slice(0, 10).toUpperCase()
}

export function FilePage() {
  const qc = useQueryClient()
  const [page, setPage] = useState(1)
  const [keyword, setKeyword] = useState('')
  const debouncedKeyword = useDebouncedValue(keyword, 250)
  const [uploading, setUploading] = useState(false)
  const [dragActive, setDragActive] = useState(false)
  const [deletingFile, setDeletingFile] = useState<FileInfo | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const query = useQuery({
    queryKey: ['files', page, debouncedKeyword],
    queryFn: () => listFiles({ page, size: 10, fileName: debouncedKeyword || undefined }),
  })

  const deleteMutation = useMutation({
    mutationFn: deleteFile,
    onSuccess: () => {
      setDeletingFile(null)
      toast.success('文件已删除')
      void qc.invalidateQueries({ queryKey: ['files'] })
    },
  })

  async function uploadSingleFile(file: File) {
    setUploading(true)
    try {
      const fd = new FormData()
      fd.append('file', file)
      await request.post('/file/upload', fd, { timeout: 120000 })
      toast.success(`文件「${file.name}」上传成功`)
      void qc.invalidateQueries({ queryKey: ['files'] })
    } catch {
      // request 拦截器已统一处理 401 刷新与错误提示
    } finally {
      setUploading(false)
    }
  }

  async function handleFileInputChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    await uploadSingleFile(file)
  }

  function handleDrop(e: React.DragEvent<HTMLElement>) {
    e.preventDefault()
    setDragActive(false)
    if (uploading) return
    const file = e.dataTransfer.files?.[0]
    if (file) void uploadSingleFile(file)
  }

  const handleDownload = useCallback(async (id: number) => {
    try {
      const url = await getFileUrl(id)
      window.open(url, '_blank', 'noopener,noreferrer')
    } catch {
      // request 拦截器已统一处理错误提示
    }
  }, [])

  const columns = useMemo<ColumnDef<FileInfo>[]>(
    () => [
      {
        accessorKey: 'fileName',
        header: '文件名',
        cell: ({ row }) => (
          <div className="flex min-w-0 items-center gap-2">
            <span className="truncate font-medium text-ink">{row.original.fileName}</span>
          </div>
        ),
      },
      {
        accessorKey: 'fileType',
        header: '类型',
        cell: ({ row }) => (
          <Badge variant="secondary" className="font-mono">
            {getFileTypeLabel(row.original)}
          </Badge>
        ),
      },
      {
        accessorKey: 'fileSize',
        header: '大小',
        cell: ({ row }) => (
          <span className="whitespace-nowrap tabular-nums text-xs text-ink-secondary">
            {formatFileSize(row.original.fileSize)}
          </span>
        ),
      },
      {
        accessorKey: 'createTime',
        header: '上传时间',
        cell: ({ row }) => (
          <span className="whitespace-nowrap tabular-nums text-xs text-ink-muted">
            {formatTime(row.original.createTime)}
          </span>
        ),
      },
      {
        id: 'actions',
        header: '操作',
        enableSorting: false,
        cell: ({ row }) => (
          <div className="flex items-center gap-1">
            <Tooltip content="下载文件">
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`下载文件 ${row.original.fileName}`}
                className="text-ink-muted hover:text-primary-text focus-visible:text-primary-text"
                onClick={() => void handleDownload(row.original.id)}
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            </Tooltip>
            <Tooltip content="删除文件">
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`删除文件 ${row.original.fileName}`}
                className="text-ink-muted hover:bg-danger-bg hover:text-danger focus-visible:bg-danger-bg focus-visible:text-danger"
                onClick={() => setDeletingFile(row.original)}
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              </Button>
            </Tooltip>
          </div>
        ),
      },
    ],
    [handleDownload],
  )

  return (
    <PageShell>
      <PageHeader
        title="文件中心"
        description="按上传者归属隔离的 MinIO 对象存储文件管理"
        divided
        actions={
          <>
            <input
              ref={fileInputRef}
              type="file"
              className="hidden"
              onChange={handleFileInputChange}
            />
            <Button loading={uploading} onClick={() => fileInputRef.current?.click()}>
              {uploading ? null : <Upload className="h-4 w-4" aria-hidden="true" />}
              {uploading ? '上传中…' : '上传文件'}
            </Button>
          </>
        }
      />

      <button
        type="button"
        disabled={uploading}
        aria-label="拖拽文件到此处或点击选择文件上传"
        onClick={() => fileInputRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault()
          if (!uploading) setDragActive(true)
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={handleDrop}
        className={cn(
          'flex w-full cursor-pointer flex-col items-center justify-center gap-1.5 rounded-[var(--radius-panel)] border border-dashed px-4 py-6 text-center transition-colors duration-[var(--duration-fast)]',
          dragActive
            ? 'border-primary bg-accent/50'
            : 'border-line bg-surface hover:border-line-strong hover:bg-surface-hover/50',
          uploading && 'pointer-events-none opacity-60',
        )}
      >
        <div className="flex h-9 w-9 items-center justify-center rounded-[var(--radius-control)] border border-line bg-surface-subtle text-ink-secondary">
          {uploading ? (
            <Loader2 className="h-4 w-4 animate-spin text-primary-text" aria-hidden="true" />
          ) : (
            <FileUp className="h-4 w-4" aria-hidden="true" />
          )}
        </div>
        <div className="text-sm font-medium text-ink">
          {uploading ? '正在上传文件到 MinIO…' : '拖拽文件到此处，或点击选择文件'}
        </div>
        <div className="text-xs text-ink-muted">
          文件按当前账号归属隔离存储，支持安全临时链接下载
        </div>
      </button>

      <PageToolbar
        left={
          <div className="relative w-64">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted"
              aria-hidden="true"
            />
            <Input
              size="sm"
              aria-label="按文件名搜索"
              value={keyword}
              onChange={(e) => {
                setKeyword(e.target.value)
                setPage(1)
              }}
              placeholder="按文件名搜索…"
              className="pl-8"
            />
          </div>
        }
        right={
          query.data ? (
            <span className="text-xs tabular-nums text-ink-muted">
              共 {query.data.total.toLocaleString()} 个文件
            </span>
          ) : null
        }
      />

      <DataTable
        columns={columns}
        data={query.data?.records ?? []}
        isLoading={query.isLoading}
        isError={query.isError}
        error={query.error ? getErrorMessage(query.error, '文件列表加载失败') : null}
        onRetry={() => void query.refetch()}
        emptyTitle={debouncedKeyword ? '未找到匹配文件' : '暂无已上传文件'}
        emptyDescription={
          debouncedKeyword ? '请尝试调整搜索关键词' : '点击上方区域或「上传文件」按钮开始上传'
        }
        pagination={{ page, size: 10, total: query.data?.total ?? 0, onPageChange: setPage }}
      />

      <ConfirmDialog
        open={Boolean(deletingFile)}
        onOpenChange={(open) => {
          if (!open) setDeletingFile(null)
        }}
        title="确认删除文件"
        description={
          deletingFile
            ? `删除后将从对象存储中移除文件「${deletingFile.fileName}」，此操作不可撤销。`
            : undefined
        }
        confirmText="删除"
        variant="destructive"
        loading={deleteMutation.isPending}
        onConfirm={() => {
          if (deletingFile) deleteMutation.mutate(deletingFile.id)
        }}
      />
    </PageShell>
  )
}

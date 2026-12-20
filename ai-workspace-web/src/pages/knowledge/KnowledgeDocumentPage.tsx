import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import type { ColumnDef } from '@tanstack/react-table'
import { Database, FileUp, Loader2, RefreshCw, Search, Trash2, Upload } from 'lucide-react'
import { type DragEvent, useEffect, useMemo, useRef, useState } from 'react'
import { deleteDocument, listDocuments, listKnowledgeBases } from '@/api/kb'
import request from '@/api/request'
import {
  Badge,
  Button,
  ConfirmDialog,
  DataTable,
  EmptyState,
  ErrorState,
  Input,
  PageHeader,
  PageShell,
  PageToolbar,
  Select,
  StatusBadge,
  Tooltip,
  toast,
} from '@/components/ui'
import { useDebouncedValue } from '@/hooks/useDebouncedValue'
import { cn } from '@/lib/cn'
import { sessionToken } from '@/stores/userScope'
import type { KbDocument } from '@/types'
import { formatFileSize, formatTime, getErrorMessage } from '@/utils/format'

const SUPPORTED_EXT_LIST = [
  'pdf',
  'txt',
  'md',
  'doc',
  'docx',
  'xls',
  'xlsx',
  'png',
  'jpg',
  'jpeg',
  'bmp',
  'tif',
  'tiff',
  'webp',
] as const

const ACCEPTED_DOC_TYPES = SUPPORTED_EXT_LIST.map((ext) => `.${ext}`).join(',')

function isSupportedFile(fileName: string): boolean {
  if (!fileName.includes('.')) return false
  const ext = fileName.split('.').pop()?.toLowerCase() ?? ''
  return (SUPPORTED_EXT_LIST as readonly string[]).includes(ext)
}

function getInitialKbIdFromUrl(): number | undefined {
  if (typeof window === 'undefined') return undefined
  const raw = new URLSearchParams(window.location.search).get('kbId')
  if (!raw) return undefined
  const parsed = Number(raw)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined
}

export function KnowledgeDocumentPage() {
  const qc = useQueryClient()
  const [selectedKbId, setSelectedKbId] = useState<number | undefined>(getInitialKbIdFromUrl)
  const [page, setPage] = useState(1)
  const [keyword, setKeyword] = useState('')
  const debouncedKeyword = useDebouncedValue(keyword, 250)
  const [uploading, setUploading] = useState(false)
  const [uploadingFileName, setUploadingFileName] = useState<string | null>(null)
  const [isDragging, setIsDragging] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<KbDocument | null>(null)
  const pendingDeleteIdsRef = useRef<Set<number>>(new Set())
  const fileRef = useRef<HTMLInputElement>(null)

  const kbQuery = useQuery({ queryKey: ['kb', 'list'], queryFn: listKnowledgeBases })
  const effectiveKbId =
    (selectedKbId && (!kbQuery.data || kbQuery.data.some((kb) => kb.id === selectedKbId))
      ? selectedKbId
      : undefined) ?? kbQuery.data?.[0]?.id

  const docsQuery = useQuery({
    queryKey: ['kb', 'documents', effectiveKbId, page],
    queryFn: () => listDocuments({ kbId: effectiveKbId!, page, size: 10 }),
    enabled: !!effectiveKbId,
    refetchInterval: (query) => {
      const records = query.state.data?.records ?? []
      return records.some(
        (d) => d.status === 'PENDING' || d.status === 'PROCESSING' || d.status === 'DELETING',
      )
        ? 4000
        : false
    },
  })

  const records = docsQuery.data?.records ?? []
  const hasActiveBuild = records.some(
    (d) => d.status === 'PENDING' || d.status === 'PROCESSING' || d.status === 'DELETING',
  )

  useEffect(() => {
    if (!docsQuery.data || pendingDeleteIdsRef.current.size === 0) return
    const currentIds = new Set(docsQuery.data.records.map((d) => d.id))
    for (const id of [...pendingDeleteIdsRef.current]) {
      if (!currentIds.has(id)) {
        pendingDeleteIdsRef.current.delete(id)
        toast.success('文档已删除')
      }
    }
  }, [docsQuery.data])

  const filteredRecords = useMemo(() => {
    const q = debouncedKeyword.trim().toLowerCase()
    if (!q) return records
    return records.filter((d) => d.fileName.toLowerCase().includes(q))
  }, [records, debouncedKeyword])

  const deleteMutation = useMutation({
    mutationFn: deleteDocument,
    onSuccess: (_data, docId) => {
      setDeleteTarget(null)
      pendingDeleteIdsRef.current.add(docId)
      toast.success('已受理文档删除，正在后台清理')
      void qc.invalidateQueries({ queryKey: ['kb', 'documents', effectiveKbId] })
    },
  })

  async function uploadFile(file: File) {
    if (!effectiveKbId || uploading) return
    const token = sessionToken()
    if (!token) {
      toast.error(token === null ? '登录上下文已变更，请刷新后重试' : '登录已失效，请重新登录')
      return
    }
    if (!isSupportedFile(file.name)) {
      toast.error(
        '不支持的文件格式，请上传 PDF / TXT / MD / DOC / DOCX / XLS / XLSX 或常见图片文件',
      )
      return
    }
    setUploading(true)
    setUploadingFileName(file.name)
    try {
      const fd = new FormData()
      fd.append('file', file)
      fd.append('kbId', String(effectiveKbId))
      await request.post('/document/upload', fd, { timeout: 120000 })
      toast.success('文档已上传，正在后台解析切片')
      void qc.invalidateQueries({ queryKey: ['kb', 'documents', effectiveKbId] })
    } catch {
      // request 拦截器已统一处理 401 刷新与错误提示
    } finally {
      setUploading(false)
      setUploadingFileName(null)
    }
  }

  async function handleFileInputChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    await uploadFile(file)
  }

  function handleDragOver(e: DragEvent<HTMLElement>) {
    e.preventDefault()
    if (!effectiveKbId || uploading) return
    if (!isDragging) setIsDragging(true)
  }

  function handleDragLeave(e: DragEvent<HTMLElement>) {
    e.preventDefault()
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
    setIsDragging(false)
  }

  async function handleDrop(e: DragEvent<HTMLElement>) {
    e.preventDefault()
    setIsDragging(false)
    if (!effectiveKbId || uploading) return
    const file = e.dataTransfer.files?.[0]
    if (!file) return
    await uploadFile(file)
  }

  const columns = useMemo<ColumnDef<KbDocument>[]>(
    () => [
      {
        accessorKey: 'fileName',
        header: '文档名称',
        cell: ({ row }) => (
          <div className="min-w-0">
            <div className="truncate font-medium text-ink">{row.original.fileName}</div>
            {row.original.fileSize > 0 ? (
              <div className="font-mono text-[11px] text-ink-muted tabular-nums">
                {formatFileSize(row.original.fileSize)}
              </div>
            ) : null}
          </div>
        ),
      },
      {
        accessorKey: 'status',
        header: '构建状态',
        cell: ({ row }) => <StatusBadge status={row.original.status} />,
      },
      {
        accessorKey: 'fileType',
        header: '类型',
        cell: ({ row }) =>
          row.original.fileType ? (
            <Badge variant="outline" className="font-mono uppercase">
              {row.original.fileType}
            </Badge>
          ) : (
            <span className="text-ink-muted">—</span>
          ),
      },
      {
        accessorKey: 'createTime',
        header: '上传时间',
        cell: ({ row }) => (
          <span className="font-mono text-xs text-ink-muted tabular-nums">
            {formatTime(row.original.createTime)}
          </span>
        ),
      },
      {
        id: 'actions',
        header: '操作',
        enableSorting: false,
        cell: ({ row }) => (
          <Tooltip content="删除文档">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={`删除文档「${row.original.fileName}」`}
              className="text-ink-muted hover:bg-danger-bg hover:text-danger focus-visible:text-danger"
              onClick={() => setDeleteTarget(row.original)}
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          </Tooltip>
        ),
      },
    ],
    [],
  )

  return (
    <PageShell>
      <PageHeader
        title="文档管理"
        description="支持文档解析、图片 OCR 与向量/全文索引自动轮询构建"
        divided
        actions={
          <>
            <input
              ref={fileRef}
              type="file"
              accept={ACCEPTED_DOC_TYPES}
              className="hidden"
              onChange={(e) => void handleFileInputChange(e)}
            />
            <Button
              disabled={!effectiveKbId}
              loading={uploading}
              onClick={() => fileRef.current?.click()}
            >
              {!uploading ? <Upload className="h-4 w-4" aria-hidden="true" /> : null}
              {uploading ? '上传中…' : '上传文档'}
            </Button>
          </>
        }
      />

      {kbQuery.isError ? (
        <ErrorState
          title="知识库列表加载失败"
          message={getErrorMessage(kbQuery.error, '知识库列表加载失败')}
          onRetry={() => void kbQuery.refetch()}
        />
      ) : !kbQuery.isLoading && (kbQuery.data?.length ?? 0) === 0 ? (
        <div className="rounded-[var(--radius-panel)] border border-line bg-surface">
          <EmptyState
            icon={<Database className="h-4 w-4" aria-hidden="true" />}
            title="请先创建知识库"
            description="上传文档前需要先创建一个私有知识库作为索引容器"
            action={
              <Button variant="outline" size="sm" asChild>
                <Link to="/knowledge/base">前往知识库管理</Link>
              </Button>
            }
          />
        </div>
      ) : (
        <>
          <PageToolbar
            left={
              <>
                <div className="w-56">
                  <Select
                    size="sm"
                    aria-label="选择知识库"
                    value={effectiveKbId ?? ''}
                    disabled={kbQuery.isLoading}
                    onChange={(e) => {
                      setSelectedKbId(Number(e.target.value))
                      setPage(1)
                      setKeyword('')
                    }}
                  >
                    {(kbQuery.data ?? []).map((kb) => (
                      <option key={kb.id} value={kb.id}>
                        {kb.kbName}
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="relative w-full sm:w-64">
                  <Search
                    className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted"
                    aria-hidden="true"
                  />
                  <Input
                    size="sm"
                    aria-label="搜索文档名称"
                    value={keyword}
                    onChange={(e) => setKeyword(e.target.value)}
                    placeholder="按文档名称筛选当前页…"
                    className="pl-8"
                  />
                </div>
              </>
            }
            right={
              <>
                {debouncedKeyword.trim() ? (
                  <Badge variant="secondary" className="tabular-nums">
                    当前页筛选：{filteredRecords.length} / {records.length} 条
                  </Badge>
                ) : null}
                {hasActiveBuild ? (
                  <Badge variant="info" dot>
                    构建状态自动刷新中
                  </Badge>
                ) : null}
                <Tooltip content="刷新文档列表">
                  <span className="inline-flex">
                    <Button
                      variant="outline"
                      size="icon-sm"
                      aria-label="刷新文档列表"
                      className="text-ink-muted hover:text-ink"
                      disabled={!effectiveKbId || docsQuery.isFetching}
                      onClick={() => void docsQuery.refetch()}
                    >
                      <RefreshCw
                        className={cn('h-3.5 w-3.5', docsQuery.isFetching && 'animate-spin')}
                        aria-hidden="true"
                      />
                    </Button>
                  </span>
                </Tooltip>
              </>
            }
          />

          <section
            aria-label="文档拖拽上传区域"
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={(e) => void handleDrop(e)}
            className={cn(
              'flex flex-col items-center justify-between gap-3 rounded-[var(--radius-panel)] border border-dashed px-4 py-4 transition-colors duration-[var(--duration-fast)] sm:flex-row',
              isDragging
                ? 'border-primary bg-accent'
                : 'border-line-strong bg-surface hover:border-primary/50',
              (!effectiveKbId || uploading) && 'opacity-75',
            )}
          >
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--radius-control)] border border-line bg-surface-subtle text-ink-secondary">
                {uploading ? (
                  <Loader2 className="h-4 w-4 animate-spin text-primary-text" aria-hidden="true" />
                ) : (
                  <FileUp className="h-4 w-4" aria-hidden="true" />
                )}
              </div>
              <div className="space-y-0.5 text-xs">
                <p className="font-medium text-ink">
                  {uploading
                    ? `正在上传「${uploadingFileName ?? '文件'}」…`
                    : isDragging
                      ? '松开鼠标即可上传到当前知识库'
                      : '拖拽文档至此区域，或点击右侧按钮选择文件上传'}
                </p>
                <p className="text-ink-muted">
                  支持文档格式：PDF / TXT / MD / DOC / DOCX / XLS / XLSX；图片 OCR：PNG / JPG / JPEG
                  / BMP / TIF / TIFF / WebP
                </p>
              </div>
            </div>
            <Button
              variant="outline"
              size="sm"
              disabled={!effectiveKbId || uploading}
              onClick={() => fileRef.current?.click()}
            >
              选择文件
            </Button>
          </section>

          <DataTable
            columns={columns}
            data={filteredRecords}
            isLoading={kbQuery.isLoading || docsQuery.isLoading}
            isError={docsQuery.isError}
            error={docsQuery.isError ? getErrorMessage(docsQuery.error, '文档列表加载失败') : null}
            onRetry={() => void docsQuery.refetch()}
            emptyTitle={debouncedKeyword.trim() ? '当前页无匹配文档' : '该知识库暂无文档'}
            emptyDescription={
              debouncedKeyword.trim()
                ? '请尝试清空筛选词或翻页查找'
                : '拖拽文件至上方上传区域或点击「上传文档」开始构建知识索引'
            }
            emptyAction={
              debouncedKeyword.trim() ? (
                <Button variant="outline" size="sm" onClick={() => setKeyword('')}>
                  清空筛选
                </Button>
              ) : (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={!effectiveKbId || uploading}
                  onClick={() => fileRef.current?.click()}
                >
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                  上传文档
                </Button>
              )
            }
            pagination={
              debouncedKeyword.trim()
                ? {
                    page: 1,
                    size: Math.max(filteredRecords.length, 10),
                    total: filteredRecords.length,
                    onPageChange: () => {},
                  }
                : {
                    page,
                    size: 10,
                    total: docsQuery.data?.total ?? 0,
                    onPageChange: setPage,
                  }
            }
          />
        </>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null)
        }}
        title="删除文档"
        description={
          deleteTarget
            ? `确认删除文档「${deleteTarget.fileName}」？该文档对应的向量与全文切片将同步清理。`
            : undefined
        }
        confirmText="确认删除"
        variant="destructive"
        loading={deleteMutation.isPending}
        onConfirm={() => {
          if (deleteTarget) deleteMutation.mutate(deleteTarget.id)
        }}
      />
    </PageShell>
  )
}

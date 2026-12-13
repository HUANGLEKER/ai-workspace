import { deleteDocument, listDocuments, listKnowledgeBases } from '@/api/kb'
import { Badge, Button, DataTable, PageHeader, PageShell, Select, toast } from '@/components/ui'
import { sessionToken } from '@/stores/userScope'
import type { KbDocument } from '@/types'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ColumnDef } from '@tanstack/react-table'
import { Trash2, Upload } from 'lucide-react'
import { useRef, useState } from 'react'

const ACCEPTED_DOC_TYPES =
  '.pdf,.txt,.md,.doc,.docx,.xls,.xlsx,.png,.jpg,.jpeg,.bmp,.tif,.tiff,.webp'

export function KnowledgeDocumentPage() {
  const qc = useQueryClient()
  const [selectedKbId, setSelectedKbId] = useState<number | undefined>()
  const [page, setPage] = useState(1)
  const [uploading, setUploading] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  const kbQuery = useQuery({ queryKey: ['kb', 'list'], queryFn: listKnowledgeBases })
  const effectiveKbId = selectedKbId ?? kbQuery.data?.[0]?.id

  const docsQuery = useQuery({
    queryKey: ['kb', 'documents', effectiveKbId, page],
    queryFn: () => listDocuments({ kbId: effectiveKbId!, page, size: 10 }),
    enabled: !!effectiveKbId,
    refetchInterval: (query) => {
      const records = query.state.data?.records ?? []
      return records.some((d) => d.status === 'PENDING' || d.status === 'PROCESSING') ? 4000 : false
    },
  })

  const deleteMutation = useMutation({
    mutationFn: deleteDocument,
    onSuccess: () => {
      toast.success('文档已删除')
      void qc.invalidateQueries({ queryKey: ['kb', 'documents', effectiveKbId] })
    },
  })

  async function handleUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file || !effectiveKbId) return
    const token = sessionToken()
    if (!token) {
      toast.error('登录上下文已变更，请重新登录')
      return
    }
    setUploading(true)
    try {
      const fd = new FormData()
      fd.append('file', file)
      fd.append('kbId', String(effectiveKbId))
      const res = await fetch('/api/document/upload', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: fd,
      })
      const json = await res.json()
      if (json.code !== 200) throw new Error(json.message || '上传失败')
      toast.success('文档已上传，正在后台解析切片')
      void qc.invalidateQueries({ queryKey: ['kb', 'documents', effectiveKbId] })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '上传失败')
    } finally {
      setUploading(false)
    }
  }

  const columns: ColumnDef<KbDocument>[] = [
    { accessorKey: 'fileName', header: '文档名称' },
    {
      accessorKey: 'status',
      header: '构建状态',
      cell: ({ row }) => {
        const s = row.original.status
        const variant =
          s === 'DONE'
            ? 'success'
            : s === 'FAILED'
              ? 'danger'
              : s === 'PROCESSING'
                ? 'warning'
                : 'secondary'
        return <Badge variant={variant}>{s}</Badge>
      },
    },
    { accessorKey: 'fileType', header: '类型', cell: ({ row }) => row.original.fileType || '—' },
    { accessorKey: 'createTime', header: '上传时间' },
    {
      id: 'actions',
      header: '操作',
      enableSorting: false,
      cell: ({ row }) => (
        <Button
          variant="ghost"
          size="sm"
          className="text-danger hover:text-danger"
          onClick={() => {
            if (window.confirm(`确认删除文档「${row.original.fileName}」？`)) {
              deleteMutation.mutate(row.original.id)
            }
          }}
        >
          <Trash2 className="h-3.5 w-3.5" />
        </Button>
      ),
    },
  ]

  return (
    <PageShell>
      <PageHeader
        title="文档管理"
        description="支持 pdf / txt / md / doc / docx / xls / xlsx 及常见图片 OCR 解析与自动轮询构建状态"
        actions={
          <>
            <input
              ref={fileRef}
              type="file"
              accept={ACCEPTED_DOC_TYPES}
              className="hidden"
              onChange={handleUpload}
            />
            <Button disabled={!effectiveKbId || uploading} onClick={() => fileRef.current?.click()}>
              <Upload className="h-4 w-4" />
              {uploading ? '上传中…' : '上传文档'}
            </Button>
          </>
        }
      />

      <div className="w-72">
        <Select
          aria-label="选择知识库"
          value={effectiveKbId ?? ''}
          onChange={(e) => {
            setSelectedKbId(Number(e.target.value))
            setPage(1)
          }}
        >
          {(kbQuery.data ?? []).map((kb) => (
            <option key={kb.id} value={kb.id}>
              {kb.kbName}
            </option>
          ))}
        </Select>
      </div>

      <DataTable
        columns={columns}
        data={docsQuery.data?.records ?? []}
        isLoading={docsQuery.isLoading}
        emptyText={effectiveKbId ? '该知识库暂无文档' : '请先创建知识库'}
        pagination={{ page, size: 10, total: docsQuery.data?.total ?? 0, onPageChange: setPage }}
      />
    </PageShell>
  )
}

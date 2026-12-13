import { deleteFile, getFileUrl, listFiles } from '@/api/file'
import { Button, DataTable, Input, PageHeader, PageShell, toast } from '@/components/ui'
import { sessionToken } from '@/stores/userScope'
import type { FileInfo } from '@/types'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ColumnDef } from '@tanstack/react-table'
import { Download, Search, Trash2, Upload } from 'lucide-react'
import { useRef, useState } from 'react'

export function FilePage() {
  const qc = useQueryClient()
  const [page, setPage] = useState(1)
  const [keyword, setKeyword] = useState('')
  const [uploading, setUploading] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const query = useQuery({
    queryKey: ['files', page, keyword],
    queryFn: () => listFiles({ page, size: 10, fileName: keyword || undefined }),
  })

  const deleteMutation = useMutation({
    mutationFn: deleteFile,
    onSuccess: () => {
      toast.success('文件已删除')
      void qc.invalidateQueries({ queryKey: ['files'] })
    },
  })

  async function handleUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    const token = sessionToken()
    if (!token) {
      toast.error('登录上下文已变更，请重新登录')
      return
    }
    setUploading(true)
    try {
      const fd = new FormData()
      fd.append('file', file)
      const res = await fetch('/api/file/upload', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: fd,
      })
      const json = await res.json()
      if (json.code !== 200) throw new Error(json.message || '上传失败')
      toast.success('文件上传成功')
      void qc.invalidateQueries({ queryKey: ['files'] })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '上传失败')
    } finally {
      setUploading(false)
    }
  }

  async function handleDownload(id: number) {
    try {
      const url = await getFileUrl(id)
      window.open(url, '_blank', 'noopener,noreferrer')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '获取下载链接失败')
    }
  }

  const columns: ColumnDef<FileInfo>[] = [
    { accessorKey: 'fileName', header: '文件名' },
    {
      accessorKey: 'fileSize',
      header: '大小',
      cell: ({ row }) => {
        const size = row.original.fileSize ?? 0
        return size > 1024 * 1024
          ? `${(size / 1024 / 1024).toFixed(2)} MB`
          : `${Math.max(1, Math.round(size / 1024))} KB`
      },
    },
    { accessorKey: 'createTime', header: '上传时间' },
    {
      id: 'actions',
      header: '操作',
      enableSorting: false,
      cell: ({ row }) => (
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="sm" onClick={() => void handleDownload(row.original.id)}>
            <Download className="h-3.5 w-3.5" />
            下载
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="text-danger hover:text-danger"
            onClick={() => {
              if (window.confirm(`确认删除文件「${row.original.fileName}」？`)) {
                deleteMutation.mutate(row.original.id)
              }
            }}
          >
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        </div>
      ),
    },
  ]

  return (
    <PageShell>
      <PageHeader
        title="文件中心"
        description="按上传者归属隔离的 MinIO 对象存储文件管理"
        actions={
          <>
            <input ref={fileInputRef} type="file" className="hidden" onChange={handleUpload} />
            <Button disabled={uploading} onClick={() => fileInputRef.current?.click()}>
              <Upload className="h-4 w-4" />
              {uploading ? '上传中…' : '上传文件'}
            </Button>
          </>
        }
      />

      <div className="relative w-64">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
        <Input
          value={keyword}
          onChange={(e) => {
            setKeyword(e.target.value)
            setPage(1)
          }}
          placeholder="按文件名搜索…"
          className="pl-9"
        />
      </div>

      <DataTable
        columns={columns}
        data={query.data?.records ?? []}
        isLoading={query.isLoading}
        pagination={{ page, size: 10, total: query.data?.total ?? 0, onPageChange: setPage }}
      />
    </PageShell>
  )
}

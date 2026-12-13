import {
  type Plugin,
  type PluginManifest,
  deletePlugin,
  importPluginManifest,
  listPlugins,
} from '@/api/plugin'
import {
  Badge,
  Button,
  DataTable,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  PageHeader,
  PageShell,
  Textarea,
  toast,
} from '@/components/ui'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ColumnDef } from '@tanstack/react-table'
import { Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'

const SAMPLE_MANIFEST = JSON.stringify(
  {
    name: 'example-plugin',
    version: '1.0.0',
    description: '示例插件 Manifest',
    tools: [
      {
        name: 'fetch_status',
        description: '查询远程状态',
        method: 'GET',
        url: 'https://api.example.com/status',
      },
    ],
  },
  null,
  2,
)

export function PluginPage() {
  const qc = useQueryClient()
  const [dialogOpen, setDialogOpen] = useState(false)
  const [manifestText, setManifestText] = useState(SAMPLE_MANIFEST)

  const query = useQuery({ queryKey: ['plugins'], queryFn: listPlugins })

  const importMutation = useMutation({
    mutationFn: async () => {
      const parsed = JSON.parse(manifestText) as PluginManifest
      return importPluginManifest(parsed)
    },
    onSuccess: () => {
      setDialogOpen(false)
      toast.success('插件已导入')
      void qc.invalidateQueries({ queryKey: ['plugins'] })
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : 'Manifest 解析或导入失败'),
  })

  const deleteMutation = useMutation({
    mutationFn: deletePlugin,
    onSuccess: () => {
      toast.success('插件已删除')
      void qc.invalidateQueries({ queryKey: ['plugins'] })
    },
    onError: (err) => toast.error(err instanceof Error ? err.message : '删除失败'),
  })

  const columns: ColumnDef<Plugin>[] = [
    { accessorKey: 'name', header: '插件名称' },
    {
      accessorKey: 'version',
      header: '版本',
      cell: ({ row }) => <Badge variant="outline">v{row.original.version}</Badge>,
    },
    { accessorKey: 'toolCount', header: '工具数', cell: ({ row }) => row.original.toolCount ?? 0 },
    {
      accessorKey: 'description',
      header: '描述',
      cell: ({ row }) => row.original.description || '—',
    },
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
            if (window.confirm(`确认删除插件「${row.original.name}」？`)) {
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
        title="插件平台"
        description="导入 Plugin Manifest 自动生成工具中心可用能力"
        actions={
          <Button onClick={() => setDialogOpen(true)}>
            <Plus className="h-4 w-4" />
            导入 Manifest
          </Button>
        }
      />

      <DataTable columns={columns} data={query.data ?? []} isLoading={query.isLoading} />

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>导入 Plugin Manifest (JSON)</DialogTitle>
          </DialogHeader>
          <Textarea
            rows={14}
            className="font-mono text-xs"
            value={manifestText}
            onChange={(e) => setManifestText(e.target.value)}
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>
              取消
            </Button>
            <Button disabled={importMutation.isPending} onClick={() => importMutation.mutate()}>
              {importMutation.isPending ? '导入中…' : '导入'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageShell>
  )
}

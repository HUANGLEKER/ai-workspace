import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ColumnDef } from '@tanstack/react-table'
import { Braces, CheckCircle2, Plus, RotateCcw, Search, Trash2, XCircle } from 'lucide-react'
import { useMemo, useState } from 'react'
import {
  deletePlugin,
  importPluginManifest,
  listPlugins,
  type Plugin,
  type PluginManifest,
} from '@/api/plugin'
import {
  Badge,
  Button,
  ConfirmDialog,
  DataTable,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FormField,
  Input,
  PageHeader,
  PageShell,
  PageToolbar,
  Textarea,
  Tooltip,
  toast,
} from '@/components/ui'
import { useDebouncedValue } from '@/hooks/useDebouncedValue'
import { getErrorMessage } from '@/utils/format'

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

function parseManifestValidation(text: string): {
  valid: boolean
  error: string | null
  toolCount: number
} {
  const trimmed = text.trim()
  if (!trimmed) return { valid: false, error: '请输入 JSON 格式的 Manifest 内容', toolCount: 0 }
  try {
    const parsed = JSON.parse(trimmed) as Partial<PluginManifest>
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { valid: false, error: 'Manifest 顶层必须为 JSON 对象', toolCount: 0 }
    }
    if (!parsed.name || typeof parsed.name !== 'string') {
      return { valid: false, error: '缺少必填字符串字段 name', toolCount: 0 }
    }
    const toolCount = Array.isArray(parsed.tools) ? parsed.tools.length : 0
    return { valid: true, error: null, toolCount }
  } catch (err) {
    return {
      valid: false,
      error: err instanceof Error ? err.message : 'JSON 语法错误',
      toolCount: 0,
    }
  }
}

export function PluginPage() {
  const qc = useQueryClient()
  const [keyword, setKeyword] = useState('')
  const debouncedKeyword = useDebouncedValue(keyword, 250)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [manifestText, setManifestText] = useState(SAMPLE_MANIFEST)
  const [deletingPlugin, setDeletingPlugin] = useState<Plugin | null>(null)

  const query = useQuery({ queryKey: ['plugins'], queryFn: listPlugins })

  const manifestCheck = useMemo(() => parseManifestValidation(manifestText), [manifestText])

  const filteredData = useMemo(() => {
    const list = query.data ?? []
    const kw = debouncedKeyword.trim().toLowerCase()
    if (!kw) return list
    return list.filter(
      (item) =>
        item.name.toLowerCase().includes(kw) ||
        (item.version || '').toLowerCase().includes(kw) ||
        (item.description || '').toLowerCase().includes(kw),
    )
  }, [query.data, debouncedKeyword])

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
    onError: (err) => toast.error(getErrorMessage(err, 'Manifest 解析或导入失败')),
  })

  const deleteMutation = useMutation({
    mutationFn: deletePlugin,
    onSuccess: () => {
      setDeletingPlugin(null)
      toast.success('插件已删除')
      void qc.invalidateQueries({ queryKey: ['plugins'] })
    },
    onError: (err) => toast.error(getErrorMessage(err, '删除失败')),
  })

  function formatManifest() {
    if (!manifestCheck.valid) return
    try {
      setManifestText(JSON.stringify(JSON.parse(manifestText), null, 2))
    } catch {
      // ignore
    }
  }

  const columns = useMemo<ColumnDef<Plugin>[]>(
    () => [
      {
        accessorKey: 'name',
        header: '插件名称',
        cell: ({ row }) => <span className="font-medium text-ink">{row.original.name}</span>,
      },
      {
        accessorKey: 'version',
        header: '版本',
        cell: ({ row }) => (
          <Badge variant="outline" className="font-mono tabular-nums">
            v{row.original.version}
          </Badge>
        ),
      },
      {
        accessorKey: 'toolCount',
        header: '工具数',
        cell: ({ row }) => (
          <span className="tabular-nums text-xs font-medium text-ink-secondary">
            {(row.original.toolCount ?? 0).toLocaleString()}
          </span>
        ),
      },
      {
        accessorKey: 'description',
        header: '描述',
        cell: ({ row }) => (
          <span className="line-clamp-1 text-xs text-ink-secondary">
            {row.original.description || '—'}
          </span>
        ),
      },
      {
        id: 'actions',
        header: '操作',
        enableSorting: false,
        cell: ({ row }) => (
          <Tooltip content="删除插件">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={`删除插件 ${row.original.name}`}
              className="text-ink-muted hover:bg-danger-bg hover:text-danger focus-visible:bg-danger-bg focus-visible:text-danger"
              onClick={() => setDeletingPlugin(row.original)}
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
        title="插件平台"
        description="导入 Plugin Manifest 自动生成工具中心可用能力"
        divided
        actions={
          <Button onClick={() => setDialogOpen(true)}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            导入 Manifest
          </Button>
        }
      />

      <PageToolbar
        left={
          <div className="relative w-64">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted"
              aria-hidden="true"
            />
            <Input
              size="sm"
              aria-label="搜索插件"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="按插件名称或描述搜索…"
              className="pl-8"
            />
          </div>
        }
        right={
          <span className="text-xs tabular-nums text-ink-muted">
            共 {filteredData.length.toLocaleString()} 个插件
          </span>
        }
      />

      <DataTable
        columns={columns}
        data={filteredData}
        isLoading={query.isLoading}
        isError={query.isError}
        error={query.error ? getErrorMessage(query.error, '插件列表加载失败') : null}
        onRetry={() => void query.refetch()}
        emptyTitle={debouncedKeyword ? '未找到匹配插件' : '暂无已导入插件'}
        emptyDescription={
          debouncedKeyword ? '请尝试调整搜索关键词' : '点击右上角「导入 Manifest」导入插件定义'
        }
      />

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent size="lg">
          <DialogHeader>
            <DialogTitle>导入 Plugin Manifest (JSON)</DialogTitle>
            <DialogDescription>
              支持粘贴标准插件 Manifest JSON，导入后将自动注册其中声明的工具能力
            </DialogDescription>
          </DialogHeader>

          <FormField
            label="Manifest JSON 内容"
            htmlFor="plugin-manifest"
            required
            error={!manifestCheck.valid ? manifestCheck.error : null}
          >
            <div className="space-y-2">
              <Textarea
                id="plugin-manifest"
                rows={14}
                className="font-mono text-xs leading-5"
                invalid={!manifestCheck.valid}
                value={manifestText}
                onChange={(e) => setManifestText(e.target.value)}
              />
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                {manifestCheck.valid ? (
                  <span className="inline-flex items-center gap-1 text-success">
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    JSON 语法有效（检测到 {manifestCheck.toolCount} 个工具定义）
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-danger">
                    <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                    JSON 校验未通过
                  </span>
                )}
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    onClick={() => setManifestText(SAMPLE_MANIFEST)}
                  >
                    <RotateCcw className="h-3 w-3" aria-hidden="true" />
                    恢复示例
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    disabled={!manifestCheck.valid}
                    onClick={formatManifest}
                  >
                    <Braces className="h-3 w-3" aria-hidden="true" />
                    格式化 JSON
                  </Button>
                </div>
              </div>
            </div>
          </FormField>

          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>
              取消
            </Button>
            <Button
              loading={importMutation.isPending}
              disabled={!manifestCheck.valid}
              onClick={() => importMutation.mutate()}
            >
              {importMutation.isPending ? '导入中…' : '导入'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(deletingPlugin)}
        onOpenChange={(open) => {
          if (!open) setDeletingPlugin(null)
        }}
        title="确认删除插件"
        description={
          deletingPlugin
            ? `确认删除插件「${deletingPlugin.name}」？关联生成的插件工具将一并移除。`
            : undefined
        }
        confirmText="删除"
        variant="destructive"
        loading={deleteMutation.isPending}
        onConfirm={() => {
          if (deletingPlugin) deleteMutation.mutate(deletingPlugin.id)
        }}
      />
    </PageShell>
  )
}

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  Database,
  FileText,
  MessageSquareText,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import {
  createKnowledgeBase,
  deleteKnowledgeBase,
  listKnowledgeBases,
  rebuildRag,
  updateKnowledgeBase,
} from '@/api/kb'
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  ConfirmDialog,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  ErrorState,
  FormField,
  InlineAlert,
  Input,
  PageHeader,
  PageShell,
  PageToolbar,
  SkeletonCards,
  StatusBadge,
  Textarea,
  Tooltip,
  toast,
} from '@/components/ui'
import { useDebouncedValue } from '@/hooks/useDebouncedValue'
import type { KnowledgeBase } from '@/types'
import { formatTime, getErrorMessage } from '@/utils/format'

export function KnowledgeBasePage() {
  const qc = useQueryClient()
  const [keyword, setKeyword] = useState('')
  const debouncedKeyword = useDebouncedValue(keyword, 250)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<KnowledgeBase | null>(null)
  const [form, setForm] = useState({ kbName: '', description: '' })
  const [nameError, setNameError] = useState<string | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<KnowledgeBase | null>(null)
  const [rebuildTarget, setRebuildTarget] = useState<KnowledgeBase | null>(null)

  const query = useQuery({ queryKey: ['kb', 'list'], queryFn: listKnowledgeBases })

  const filteredList = useMemo(() => {
    const items = query.data ?? []
    const q = debouncedKeyword.trim().toLowerCase()
    if (!q) return items
    return items.filter(
      (kb) =>
        kb.kbName.toLowerCase().includes(q) || (kb.description ?? '').toLowerCase().includes(q),
    )
  }, [query.data, debouncedKeyword])

  const saveMutation = useMutation({
    mutationFn: async () => {
      const kbName = form.kbName.trim()
      const description = form.description.trim()
      if (editing?.id) {
        await updateKnowledgeBase({
          id: editing.id,
          kbName,
          description,
        })
      } else {
        await createKnowledgeBase({ kbName, description })
      }
    },
    onSuccess: () => {
      setDialogOpen(false)
      setNameError(null)
      toast.success(editing ? '知识库已更新' : '知识库已创建')
      void qc.invalidateQueries({ queryKey: ['kb', 'list'] })
    },
  })

  const deleteMutation = useMutation({
    mutationFn: deleteKnowledgeBase,
    onSuccess: () => {
      setDeleteTarget(null)
      toast.success('知识库已删除')
      void qc.invalidateQueries({ queryKey: ['kb', 'list'] })
    },
  })

  const rebuildMutation = useMutation({
    mutationFn: rebuildRag,
    onSuccess: () => {
      setRebuildTarget(null)
      toast.success('已触发知识库索引重建')
    },
  })

  function openCreateDialog() {
    saveMutation.reset()
    setEditing(null)
    setForm({ kbName: '', description: '' })
    setNameError(null)
    setDialogOpen(true)
  }

  function openEditDialog(kb: KnowledgeBase) {
    saveMutation.reset()
    setEditing(kb)
    setForm({ kbName: kb.kbName, description: kb.description || '' })
    setNameError(null)
    setDialogOpen(true)
  }

  function handleSubmit() {
    if (!form.kbName.trim()) {
      setNameError('请输入知识库名称')
      return
    }
    setNameError(null)
    saveMutation.mutate()
  }

  const totalCount = query.data?.length ?? 0

  return (
    <PageShell>
      <PageHeader
        title="知识库"
        description="管理私有知识库元数据与向量/全文索引版本"
        divided
        actions={
          <Button onClick={openCreateDialog}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            新建知识库
          </Button>
        }
      />

      <PageToolbar
        left={
          <div className="relative w-full sm:w-72">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted"
              aria-hidden="true"
            />
            <Input
              size="sm"
              aria-label="搜索知识库"
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="搜索知识库名称或描述…"
              className="pl-8"
            />
          </div>
        }
        right={
          <span className="text-xs text-ink-muted tabular-nums">
            {debouncedKeyword.trim()
              ? `匹配 ${filteredList.length.toLocaleString()} / 共 ${totalCount.toLocaleString()} 个知识库`
              : `共 ${totalCount.toLocaleString()} 个知识库`}
          </span>
        }
      />

      {query.isLoading ? (
        <SkeletonCards count={6} columns={3} />
      ) : query.isError ? (
        <ErrorState
          title="知识库列表加载失败"
          message={getErrorMessage(query.error, '知识库列表加载失败')}
          onRetry={() => void query.refetch()}
        />
      ) : totalCount === 0 ? (
        <div className="rounded-[var(--radius-panel)] border border-line bg-surface">
          <EmptyState
            icon={<Database className="h-4 w-4" aria-hidden="true" />}
            title="暂无知识库"
            description="创建私有知识库以管理文档索引并支持 RAG 检索问答"
            action={
              <Button variant="outline" size="sm" onClick={openCreateDialog}>
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                新建知识库
              </Button>
            }
          />
        </div>
      ) : filteredList.length === 0 ? (
        <div className="rounded-[var(--radius-panel)] border border-line bg-surface">
          <EmptyState
            icon={<Search className="h-4 w-4" aria-hidden="true" />}
            title="未找到匹配的知识库"
            description="请尝试调整搜索关键词或清空筛选条件"
            action={
              <Button variant="outline" size="sm" onClick={() => setKeyword('')}>
                清空搜索
              </Button>
            }
          />
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {filteredList.map((kb) => (
            <Card key={kb.id} className="flex flex-col justify-between">
              <div>
                <CardHeader>
                  <div className="flex items-start justify-between gap-2">
                    <CardTitle className="line-clamp-1">{kb.kbName}</CardTitle>
                    {kb.status ? <StatusBadge status={kb.status} /> : null}
                  </div>
                  <CardDescription className="line-clamp-2 min-h-[2.25rem]">
                    {kb.description || '暂无描述'}
                  </CardDescription>
                </CardHeader>
                <CardContent className="flex items-center justify-between gap-2 text-xs text-ink-muted">
                  <div className="flex items-center gap-1.5">
                    <span>文档数</span>
                    <span className="font-mono font-semibold text-ink tabular-nums">
                      {(kb.documentCount ?? 0).toLocaleString()}
                    </span>
                  </div>
                  {kb.createTime ? (
                    <span className="font-mono text-[11px] tabular-nums">
                      {formatTime(kb.createTime)}
                    </span>
                  ) : null}
                </CardContent>
              </div>
              <CardFooter className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <Button variant="outline" size="xs" asChild>
                    <Link to="/knowledge/document" search={{ kbId: kb.id } as never}>
                      <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                      文档管理
                    </Link>
                  </Button>
                  <Button variant="outline" size="xs" asChild>
                    <Link to="/knowledge/rag" search={{ kbId: kb.id } as never}>
                      <MessageSquareText className="h-3.5 w-3.5" aria-hidden="true" />
                      知识库问答
                    </Link>
                  </Button>
                </div>
                <div className="flex items-center gap-0.5">
                  <Tooltip content="重建索引">
                    <span className="inline-flex">
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`重建知识库「${kb.kbName}」索引`}
                        className="text-ink-muted hover:bg-surface-hover hover:text-primary-text focus-visible:text-primary-text"
                        disabled={rebuildMutation.isPending}
                        onClick={() => setRebuildTarget(kb)}
                      >
                        <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                      </Button>
                    </span>
                  </Tooltip>
                  <Tooltip content="编辑知识库">
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`编辑知识库「${kb.kbName}」`}
                      className="text-ink-muted hover:bg-surface-hover hover:text-primary-text focus-visible:text-primary-text"
                      onClick={() => openEditDialog(kb)}
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    </Button>
                  </Tooltip>
                  <Tooltip content="删除知识库">
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`删除知识库「${kb.kbName}」`}
                      className="text-ink-muted hover:bg-danger-bg hover:text-danger focus-visible:text-danger"
                      onClick={() => setDeleteTarget(kb)}
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </Button>
                  </Tooltip>
                </div>
              </CardFooter>
            </Card>
          ))}
        </div>
      )}

      <Dialog
        open={dialogOpen}
        onOpenChange={(next) => {
          if (saveMutation.isPending) return
          setDialogOpen(next)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editing ? '编辑知识库' : '新建知识库'}</DialogTitle>
            <DialogDescription>
              {editing ? '更新知识库名称与业务说明' : '创建后即可上传文档并构建检索索引'}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3.5">
            {saveMutation.isError ? (
              <InlineAlert variant="danger">
                {getErrorMessage(saveMutation.error, '保存知识库失败')}
              </InlineAlert>
            ) : null}
            <FormField label="知识库名称" htmlFor="kb-name" required error={nameError}>
              <Input
                id="kb-name"
                value={form.kbName}
                invalid={Boolean(nameError)}
                placeholder="例如：产品架构文档"
                onChange={(e) => {
                  setForm((f) => ({ ...f, kbName: e.target.value }))
                  if (nameError && e.target.value.trim()) setNameError(null)
                }}
              />
            </FormField>
            <FormField label="描述" htmlFor="kb-desc" hint="简要说明该知识库的文档范围与使用场景">
              <Textarea
                id="kb-desc"
                rows={3}
                value={form.description}
                placeholder="输入知识库用途说明（可选）"
                onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
              />
            </FormField>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              disabled={saveMutation.isPending}
              onClick={() => setDialogOpen(false)}
            >
              取消
            </Button>
            <Button size="sm" loading={saveMutation.isPending} onClick={handleSubmit}>
              保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null)
        }}
        title="删除知识库"
        description={
          deleteTarget
            ? `确认删除知识库「${deleteTarget.kbName}」？该操作将同步清理关联文档的向量与全文索引，且无法恢复。`
            : undefined
        }
        confirmText="确认删除"
        variant="destructive"
        loading={deleteMutation.isPending}
        onConfirm={() => {
          if (deleteTarget) deleteMutation.mutate(deleteTarget.id)
        }}
      />

      <ConfirmDialog
        open={Boolean(rebuildTarget)}
        onOpenChange={(open) => {
          if (!open) setRebuildTarget(null)
        }}
        title="重建知识库索引"
        description={
          rebuildTarget
            ? `确认为知识库「${rebuildTarget.kbName}」触发全量索引重建？重建过程将在后台异步执行。`
            : undefined
        }
        confirmText="开始重建"
        variant="default"
        loading={rebuildMutation.isPending}
        onConfirm={() => {
          if (rebuildTarget) rebuildMutation.mutate(rebuildTarget.id)
        }}
      />
    </PageShell>
  )
}

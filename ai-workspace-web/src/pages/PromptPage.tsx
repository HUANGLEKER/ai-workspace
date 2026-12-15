import { type Prompt, addPrompt, deletePrompt, listPrompts, updatePrompt } from '@/api/prompt'
import {
  Badge,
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
  Textarea,
  Tooltip,
  toast,
} from '@/components/ui'
import { cn } from '@/lib/cn'
import { localizeRequestError } from '@/locales/zh-CN'
import { extractVars } from '@/utils/promptVars'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Copy, FileCode2, Pencil, Plus, Search, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'

function getErrorMessage(err: unknown, fallback = '操作失败'): string {
  return err instanceof Error ? localizeRequestError(err.message) : fallback
}

export function PromptPage() {
  const qc = useQueryClient()
  const [keyword, setKeyword] = useState('')
  const [selectedCategory, setSelectedCategory] = useState('')
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<Prompt | null>(null)
  const [form, setForm] = useState({ title: '', category: '', description: '', content: '' })
  const [formErrors, setFormErrors] = useState<{ title?: string; content?: string }>({})
  const [deleteTarget, setDeleteTarget] = useState<Prompt | null>(null)
  const [copiedId, setCopiedId] = useState<number | null>(null)
  const copyTimerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
    }
  }, [])

  const promptsQuery = useQuery({
    queryKey: ['prompts', ''],
    queryFn: () => listPrompts(),
  })

  const query = useQuery({
    queryKey: ['prompts', keyword.trim()],
    queryFn: () => listPrompts({ keyword: keyword.trim() || undefined }),
  })

  const categories = useMemo(() => {
    const set = new Set<string>()
    for (const p of promptsQuery.data ?? query.data ?? []) {
      const cat = p.category?.trim()
      if (cat) set.add(cat)
    }
    return Array.from(set)
  }, [promptsQuery.data, query.data])

  const filteredPrompts = useMemo(() => {
    const items = query.data ?? []
    if (!selectedCategory) return items
    return items.filter((p) => (p.category?.trim() ?? '') === selectedCategory)
  }, [query.data, selectedCategory])

  const draftVars = useMemo(() => extractVars(form.content), [form.content])

  const saveMutation = useMutation({
    mutationFn: async () => {
      const payload: Prompt = {
        title: form.title.trim(),
        category: form.category.trim() || undefined,
        description: form.description.trim() || undefined,
        content: form.content,
      }
      if (editing?.id) await updatePrompt({ ...editing, ...payload })
      else await addPrompt(payload)
    },
    onSuccess: () => {
      setDialogOpen(false)
      setFormErrors({})
      toast.success(editing ? '提示词已更新' : '提示词已创建')
      void qc.invalidateQueries({ queryKey: ['prompts'] })
    },
  })

  const deleteMutation = useMutation({
    mutationFn: deletePrompt,
    onSuccess: () => {
      setDeleteTarget(null)
      toast.success('提示词已删除')
      void qc.invalidateQueries({ queryKey: ['prompts'] })
    },
  })

  function openCreateDialog() {
    saveMutation.reset()
    setEditing(null)
    setForm({ title: '', category: '', description: '', content: '' })
    setFormErrors({})
    setDialogOpen(true)
  }

  function openEditDialog(p: Prompt) {
    saveMutation.reset()
    setEditing(p)
    setForm({
      title: p.title,
      category: p.category || '',
      description: p.description || '',
      content: p.content,
    })
    setFormErrors({})
    setDialogOpen(true)
  }

  function handleSubmit() {
    const errors: { title?: string; content?: string } = {}
    if (!form.title.trim()) errors.title = '请输入提示词标题'
    if (!form.content.trim()) errors.content = '请输入提示词正文'
    if (errors.title || errors.content) {
      setFormErrors(errors)
      return
    }
    setFormErrors({})
    saveMutation.mutate()
  }

  async function handleCopyPrompt(p: Prompt) {
    try {
      await navigator.clipboard.writeText(p.content)
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
      setCopiedId(p.id ?? -1)
      toast.success('提示词内容已复制')
      copyTimerRef.current = window.setTimeout(() => setCopiedId(null), 1600)
    } catch {
      toast.error('复制失败，请手动选择复制')
    }
  }

  const totalCount = query.data?.length ?? 0

  return (
    <PageShell>
      <PageHeader
        title="提示词中心"
        description="管理可复用的系统提示词模板与动态变量占位符"
        divided
        actions={
          <Button onClick={openCreateDialog}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            新建提示词
          </Button>
        }
      />

      <PageToolbar
        left={
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-full sm:w-64">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted"
                aria-hidden="true"
              />
              <Input
                size="sm"
                aria-label="搜索提示词"
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                placeholder="搜索提示词标题或正文…"
                className="pl-8"
              />
            </div>
            {categories.length > 0 ? (
              <fieldset
                aria-label="按分类筛选"
                className="flex flex-wrap items-center gap-1 border-0 p-0 m-0"
              >
                <button
                  type="button"
                  aria-pressed={selectedCategory === ''}
                  onClick={() => setSelectedCategory('')}
                  className={cn(
                    'h-7 rounded-[var(--radius-sm)] border px-2.5 text-xs font-medium transition-colors cursor-pointer',
                    selectedCategory === ''
                      ? 'border-primary/30 bg-accent text-accent-fg'
                      : 'border-line bg-surface text-ink-secondary hover:bg-surface-hover hover:text-ink',
                  )}
                >
                  全部
                </button>
                {categories.map((cat) => {
                  const active = selectedCategory === cat
                  return (
                    <button
                      key={cat}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setSelectedCategory(active ? '' : cat)}
                      className={cn(
                        'h-7 rounded-[var(--radius-sm)] border px-2.5 text-xs font-medium transition-colors cursor-pointer',
                        active
                          ? 'border-primary/30 bg-accent text-accent-fg'
                          : 'border-line bg-surface text-ink-secondary hover:bg-surface-hover hover:text-ink',
                      )}
                    >
                      {cat}
                    </button>
                  )
                })}
              </fieldset>
            ) : null}
          </div>
        }
        right={
          <span className="text-xs text-ink-muted tabular-nums">
            共 {filteredPrompts.length.toLocaleString()} 个模板
          </span>
        }
      />

      {query.isLoading ? (
        <SkeletonCards count={6} columns={3} />
      ) : query.isError ? (
        <ErrorState
          title="提示词列表加载失败"
          message={query.error instanceof Error ? query.error.message : null}
          onRetry={() => void query.refetch()}
        />
      ) : totalCount === 0 && !keyword.trim() ? (
        <div className="rounded-[var(--radius-panel)] border border-line bg-surface">
          <EmptyState
            icon={<FileCode2 className="h-4 w-4" aria-hidden="true" />}
            title="暂无提示词模板"
            description="创建可复用的系统提示词，支持声明动态变量并在对话或评测中直接引用"
            action={
              <Button size="sm" onClick={openCreateDialog}>
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                新建提示词
              </Button>
            }
          />
        </div>
      ) : filteredPrompts.length === 0 ? (
        <div className="rounded-[var(--radius-panel)] border border-line bg-surface">
          <EmptyState
            icon={<Search className="h-4 w-4" aria-hidden="true" />}
            title="未找到匹配的提示词"
            description="请尝试调整关键词或切换分类筛选"
            action={
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setKeyword('')
                  setSelectedCategory('')
                }}
              >
                清空筛选
              </Button>
            }
          />
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {filteredPrompts.map((p) => {
            const vars = extractVars(p.content)
            const visibleVars = vars.slice(0, 6)
            const extraVarCount = Math.max(0, vars.length - visibleVars.length)
            const isCopied = copiedId === (p.id ?? -1)
            return (
              <Card key={p.id ?? p.title} className="flex flex-col justify-between">
                <div>
                  <CardHeader>
                    <div className="flex items-start justify-between gap-2">
                      <CardTitle className="line-clamp-1">{p.title}</CardTitle>
                      {p.category ? (
                        <Badge variant="secondary" className="shrink-0">
                          {p.category}
                        </Badge>
                      ) : null}
                    </div>
                    <CardDescription className="line-clamp-2 min-h-[2.25rem]">
                      {p.description || '暂无描述'}
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <pre className="line-clamp-4 whitespace-pre-wrap break-words rounded-[var(--radius-control)] bg-surface-subtle px-3 py-2.5 font-mono text-xs leading-5 text-ink-secondary">
                      {p.content}
                    </pre>
                    {vars.length > 0 ? (
                      <div className="flex flex-wrap items-center gap-1">
                        {visibleVars.map((v) => (
                          <span
                            key={v}
                            className="inline-flex items-center rounded-[var(--radius-sm)] bg-accent px-1.5 py-0.5 font-mono text-[11px] font-medium text-accent-fg"
                          >
                            {`{{${v}}}`}
                          </span>
                        ))}
                        {extraVarCount > 0 ? (
                          <span className="inline-flex items-center rounded-[var(--radius-sm)] bg-surface-subtle px-1.5 py-0.5 font-mono text-[11px] text-ink-muted tabular-nums">
                            +{extraVarCount}
                          </span>
                        ) : null}
                      </div>
                    ) : null}
                  </CardContent>
                </div>
                <CardFooter className="flex items-center justify-between gap-2">
                  <span className="text-xs text-ink-muted tabular-nums">
                    {vars.length > 0 ? `${vars.length} 个变量` : '静态模板'}
                  </span>
                  <div className="flex items-center gap-0.5">
                    <Tooltip content={isCopied ? '已复制' : '复制正文'}>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`复制提示词「${p.title}」`}
                        onClick={() => void handleCopyPrompt(p)}
                      >
                        {isCopied ? (
                          <Check className="h-3.5 w-3.5 text-success" aria-hidden="true" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                      </Button>
                    </Tooltip>
                    <Tooltip content="编辑提示词">
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`编辑提示词「${p.title}」`}
                        onClick={() => openEditDialog(p)}
                      >
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      </Button>
                    </Tooltip>
                    {p.id ? (
                      <Tooltip content="删除提示词">
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`删除提示词「${p.title}」`}
                          className="text-danger hover:bg-danger-bg hover:text-danger"
                          onClick={() => setDeleteTarget(p)}
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </Button>
                      </Tooltip>
                    ) : null}
                  </div>
                </CardFooter>
              </Card>
            )
          })}
        </div>
      )}

      <Dialog
        open={dialogOpen}
        onOpenChange={(next) => {
          if (saveMutation.isPending) return
          setDialogOpen(next)
        }}
      >
        <DialogContent size="lg">
          <DialogHeader>
            <DialogTitle>{editing ? '编辑提示词' : '新建提示词'}</DialogTitle>
            <DialogDescription>
              使用双花括号声明占位符变量，保存后可直接在对话或评测实验中复用
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3.5">
            {saveMutation.isError ? (
              <InlineAlert variant="danger">
                {getErrorMessage(saveMutation.error, '保存提示词失败')}
              </InlineAlert>
            ) : null}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <FormField label="标题" htmlFor="p-title" required error={formErrors.title}>
                <Input
                  id="p-title"
                  value={form.title}
                  invalid={Boolean(formErrors.title)}
                  placeholder="例如：技术方案评审助手"
                  onChange={(e) => {
                    setForm((f) => ({ ...f, title: e.target.value }))
                    if (formErrors.title && e.target.value.trim()) {
                      setFormErrors((prev) => ({ ...prev, title: undefined }))
                    }
                  }}
                />
              </FormField>
              <FormField label="分类" htmlFor="p-cat" hint="可选，用于分类筛选">
                <Input
                  id="p-cat"
                  value={form.category}
                  placeholder="例如：代码审查 / 写作 / 客服"
                  onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))}
                />
              </FormField>
            </div>
            <FormField label="描述" htmlFor="p-desc">
              <Input
                id="p-desc"
                value={form.description}
                placeholder="简要说明提示词适用场景（可选）"
                onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
              />
            </FormField>
            <FormField
              label="提示词正文"
              htmlFor="p-content"
              required
              error={formErrors.content}
              hint="支持使用 {{变量名}} 格式声明动态变量，系统将自动识别"
            >
              <Textarea
                id="p-content"
                rows={7}
                className="font-mono text-xs leading-5"
                value={form.content}
                invalid={Boolean(formErrors.content)}
                placeholder="例如：你是一名资深架构师，请基于 {{背景}} 审查 {{方案}} 的风险…"
                onChange={(e) => {
                  setForm((f) => ({ ...f, content: e.target.value }))
                  if (formErrors.content && e.target.value.trim()) {
                    setFormErrors((prev) => ({ ...prev, content: undefined }))
                  }
                }}
              />
            </FormField>
            {draftVars.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1.5 rounded-[var(--radius-control)] bg-surface-subtle px-3 py-2 text-xs">
                <span className="text-ink-muted">已识别变量：</span>
                {draftVars.map((v) => (
                  <span
                    key={v}
                    className="rounded-[var(--radius-sm)] bg-accent px-1.5 py-0.5 font-mono text-[11px] font-medium text-accent-fg"
                  >
                    {`{{${v}}}`}
                  </span>
                ))}
              </div>
            ) : null}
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
        title="删除提示词"
        description={
          deleteTarget ? `确认删除提示词「${deleteTarget.title}」？删除后将无法恢复。` : undefined
        }
        confirmText="确认删除"
        variant="destructive"
        loading={deleteMutation.isPending}
        onConfirm={() => {
          if (deleteTarget?.id) deleteMutation.mutate(deleteTarget.id)
        }}
      />
    </PageShell>
  )
}

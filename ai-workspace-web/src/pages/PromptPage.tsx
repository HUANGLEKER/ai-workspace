import { type Prompt, addPrompt, deletePrompt, listPrompts, updatePrompt } from '@/api/prompt'
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  PageHeader,
  PageShell,
  Textarea,
  toast,
} from '@/components/ui'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, Search, Trash2 } from 'lucide-react'
import { useState } from 'react'

export function PromptPage() {
  const qc = useQueryClient()
  const [keyword, setKeyword] = useState('')
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<Prompt | null>(null)
  const [form, setForm] = useState({ title: '', category: '', description: '', content: '' })

  const query = useQuery({
    queryKey: ['prompts', keyword],
    queryFn: () => listPrompts({ keyword: keyword || undefined }),
  })

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (editing?.id) await updatePrompt({ ...editing, ...form })
      else await addPrompt(form)
    },
    onSuccess: () => {
      setDialogOpen(false)
      toast.success(editing ? '提示词已更新' : '提示词已创建')
      void qc.invalidateQueries({ queryKey: ['prompts'] })
    },
  })

  const deleteMutation = useMutation({
    mutationFn: deletePrompt,
    onSuccess: () => {
      toast.success('提示词已删除')
      void qc.invalidateQueries({ queryKey: ['prompts'] })
    },
  })

  return (
    <PageShell>
      <PageHeader
        title="提示词中心"
        description="管理可复用的系统提示词模板与变量定义"
        actions={
          <Button
            onClick={() => {
              setEditing(null)
              setForm({ title: '', category: '', description: '', content: '' })
              setDialogOpen(true)
            }}
          >
            <Plus className="h-4 w-4" />
            新建提示词
          </Button>
        }
      />

      <div className="relative w-72">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
        <Input
          value={keyword}
          onChange={(e) => setKeyword(e.target.value)}
          placeholder="搜索提示词…"
          className="pl-9"
        />
      </div>

      {query.isLoading ? (
        <div className="py-12 text-center text-sm text-ink-muted">正在加载…</div>
      ) : (query.data?.length ?? 0) === 0 ? (
        <div className="py-12 text-center text-sm text-ink-muted">暂无提示词模板</div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {query.data!.map((p) => (
            <Card key={p.id} className="flex flex-col justify-between">
              <CardHeader>
                <div className="flex items-start justify-between gap-2">
                  <CardTitle className="line-clamp-1">{p.title}</CardTitle>
                  {p.category ? <Badge variant="secondary">{p.category}</Badge> : null}
                </div>
                {p.description ? (
                  <CardDescription className="line-clamp-2">{p.description}</CardDescription>
                ) : null}
              </CardHeader>
              <CardContent className="space-y-4">
                <pre className="line-clamp-4 whitespace-pre-wrap rounded-lg bg-surface-sunken p-3 font-mono text-xs text-ink-muted">
                  {p.content}
                </pre>
                <div className="flex justify-end gap-1.5">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setEditing(p)
                      setForm({
                        title: p.title,
                        category: p.category || '',
                        description: p.description || '',
                        content: p.content,
                      })
                      setDialogOpen(true)
                    }}
                  >
                    编辑
                  </Button>
                  {p.id ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-danger hover:text-danger"
                      onClick={() => {
                        if (window.confirm(`确认删除提示词「${p.title}」？`))
                          deleteMutation.mutate(p.id!)
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  ) : null}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editing ? '编辑提示词' : '新建提示词'}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label htmlFor="p-title" className="text-xs font-medium text-ink">
                  标题
                </label>
                <Input
                  id="p-title"
                  value={form.title}
                  onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="p-cat" className="text-xs font-medium text-ink">
                  分类
                </label>
                <Input
                  id="p-cat"
                  value={form.category}
                  onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))}
                />
              </div>
            </div>
            <div className="space-y-1">
              <label htmlFor="p-desc" className="text-xs font-medium text-ink">
                描述
              </label>
              <Input
                id="p-desc"
                value={form.description}
                onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="p-content" className="text-xs font-medium text-ink">
                提示词正文（支持 {'{{var}}'} 变量）
              </label>
              <Textarea
                id="p-content"
                rows={6}
                value={form.content}
                onChange={(e) => setForm((f) => ({ ...f, content: e.target.value }))}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>
              取消
            </Button>
            <Button disabled={saveMutation.isPending} onClick={() => saveMutation.mutate()}>
              保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageShell>
  )
}

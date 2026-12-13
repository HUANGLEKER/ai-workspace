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
import type { KnowledgeBase } from '@/types'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, RefreshCw, Trash2 } from 'lucide-react'
import { useState } from 'react'

export function KnowledgeBasePage() {
  const qc = useQueryClient()
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editing, setEditing] = useState<KnowledgeBase | null>(null)
  const [form, setForm] = useState({ kbName: '', description: '' })

  const query = useQuery({ queryKey: ['kb', 'list'], queryFn: listKnowledgeBases })

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (editing?.id) {
        await updateKnowledgeBase({
          id: editing.id,
          kbName: form.kbName,
          description: form.description,
        })
      } else {
        await createKnowledgeBase(form)
      }
    },
    onSuccess: () => {
      setDialogOpen(false)
      toast.success(editing ? '知识库已更新' : '知识库已创建')
      void qc.invalidateQueries({ queryKey: ['kb', 'list'] })
    },
  })

  const deleteMutation = useMutation({
    mutationFn: deleteKnowledgeBase,
    onSuccess: () => {
      toast.success('知识库已删除')
      void qc.invalidateQueries({ queryKey: ['kb', 'list'] })
    },
  })

  const rebuildMutation = useMutation({
    mutationFn: rebuildRag,
    onSuccess: () => toast.success('已触发知识库索引重建'),
  })

  return (
    <PageShell>
      <PageHeader
        title="知识库"
        description="管理私有知识库元数据与向量/全文索引版本"
        actions={
          <Button
            onClick={() => {
              setEditing(null)
              setForm({ kbName: '', description: '' })
              setDialogOpen(true)
            }}
          >
            <Plus className="h-4 w-4" />
            新建知识库
          </Button>
        }
      />

      {query.isLoading ? (
        <div className="py-12 text-center text-sm text-ink-muted">正在加载…</div>
      ) : (query.data?.length ?? 0) === 0 ? (
        <div className="py-12 text-center text-sm text-ink-muted">暂无知识库，点击右上角新建</div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {query.data!.map((kb) => (
            <Card key={kb.id} className="flex flex-col justify-between">
              <CardHeader>
                <CardTitle>{kb.kbName}</CardTitle>
                <CardDescription>{kb.description || '暂无描述'}</CardDescription>
              </CardHeader>
              <CardContent className="flex items-center justify-between gap-2">
                <span className="text-xs text-ink-muted">文档数：{kb.documentCount ?? 0}</span>
                <div className="flex items-center gap-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={rebuildMutation.isPending}
                    onClick={() => rebuildMutation.mutate(kb.id)}
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    重建
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setEditing(kb)
                      setForm({ kbName: kb.kbName, description: kb.description || '' })
                      setDialogOpen(true)
                    }}
                  >
                    编辑
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-danger hover:text-danger"
                    onClick={() => {
                      if (window.confirm(`确认删除知识库「${kb.kbName}」？`)) {
                        deleteMutation.mutate(kb.id)
                      }
                    }}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editing ? '编辑知识库' : '新建知识库'}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <label htmlFor="kb-name" className="text-xs font-medium text-ink">
                名称
              </label>
              <Input
                id="kb-name"
                value={form.kbName}
                onChange={(e) => setForm((f) => ({ ...f, kbName: e.target.value }))}
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="kb-desc" className="text-xs font-medium text-ink">
                描述
              </label>
              <Textarea
                id="kb-desc"
                rows={3}
                value={form.description}
                onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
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

import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FormField,
  InlineAlert,
  Textarea,
} from '@/components/ui'
import { Play } from 'lucide-react'

export interface WorkflowRunDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  workflowName: string
  runInput: string
  onRunInputChange: (value: string) => void
  useMemory: boolean
  onUseMemoryChange: (value: boolean) => void
  isSubmitting: boolean
  onSubmit: () => void
}

export function WorkflowRunDialog({
  open,
  onOpenChange,
  workflowName,
  runInput,
  onRunInputChange,
  useMemory,
  onUseMemoryChange,
  isSubmitting,
  onSubmit,
}: WorkflowRunDialogProps) {
  return (
    <Dialog open={open} onOpenChange={(next) => !isSubmitting && onOpenChange(next)}>
      <DialogContent size="md" showClose={!isSubmitting}>
        <DialogHeader>
          <DialogTitle>异步运行工作流</DialogTitle>
          <DialogDescription>目标工作流：{workflowName || '未命名工作流'}</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <FormField
            label="运行输入参数"
            htmlFor="wf-run-input"
            hint="支持纯文本或 JSON 格式，作为起始节点的初始输入"
          >
            <Textarea
              id="wf-run-input"
              rows={4}
              value={runInput}
              disabled={isSubmitting}
              onChange={(e) => onRunInputChange(e.target.value)}
              placeholder="输入运行参数文本或 JSON…"
            />
          </FormField>

          <label className="flex cursor-pointer items-center gap-2 text-xs text-ink-secondary">
            <input
              type="checkbox"
              checked={useMemory}
              disabled={isSubmitting}
              onChange={(e) => onUseMemoryChange(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-line accent-[var(--c-primary)]"
            />
            <span>启用用户记忆增强</span>
          </label>

          <InlineAlert variant="info">
            本次请求将附带唯一幂等键异步受理，失败重试将自动复用同一幂等键，并在画布下方实时追踪持久化事件流。
          </InlineAlert>
        </div>

        <DialogFooter>
          <Button
            variant="outline"
            size="sm"
            disabled={isSubmitting}
            onClick={() => onOpenChange(false)}
          >
            取消
          </Button>
          <Button
            size="sm"
            loading={isSubmitting}
            disabled={isSubmitting}
            onClick={() => {
              if (!isSubmitting) onSubmit()
            }}
          >
            <Play className="h-3.5 w-3.5" aria-hidden="true" />
            启动异步运行
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

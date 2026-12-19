import type { WorkflowRunStep } from '@/api/workflow'
import {
  Badge,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  EmptyState,
  ErrorState,
  InlineAlert,
  SkeletonRows,
  StatusBadge,
} from '@/components/ui'
import { localizeStatus } from '@/locales/zh-CN'
import { formatTime } from '@/utils/format'
import { getWorkflowNodeMeta } from './workflowDefinition'

export interface WorkflowRunStepsDialogProps {
  runId: number | null
  onClose: () => void
  steps: WorkflowRunStep[]
  isLoading: boolean
  isError: boolean
  errorMessage?: string | null
  onRetry: () => void
}

export function WorkflowRunStepsDialog({
  runId,
  onClose,
  steps,
  isLoading,
  isError,
  errorMessage,
  onRetry,
}: WorkflowRunStepsDialogProps) {
  return (
    <Dialog open={runId !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle className="tabular-nums">运行步骤明细（Run #{runId}）</DialogTitle>
          <DialogDescription>
            查看各节点的执行状态、尝试次数、副作用标记与输出结果
          </DialogDescription>
        </DialogHeader>

        {isLoading ? (
          <div className="py-4">
            <SkeletonRows rows={6} />
          </div>
        ) : isError ? (
          <ErrorState compact title="加载运行步骤失败" message={errorMessage} onRetry={onRetry} />
        ) : steps.length === 0 ? (
          <EmptyState compact title="暂无步骤记录" description="该运行尚未产生持久化节点步骤" />
        ) : (
          <div className="max-h-[62vh] divide-y divide-line overflow-y-auto rounded-[var(--radius-panel)] border border-line bg-surface">
            {steps.map((step, index) => {
              const meta = getWorkflowNodeMeta(step.nodeType)
              return (
                <div key={step.id} className="space-y-2 p-3.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-[var(--radius-sm)] bg-surface-subtle font-mono text-[11px] font-semibold text-ink-muted tabular-nums">
                        {index + 1}
                      </span>
                      <span className="truncate font-mono font-semibold text-ink">
                        {step.nodeId}
                      </span>
                      <Badge variant={meta.badgeVariant} className="px-1.5 py-0 text-[10px]">
                        {meta.label}
                      </Badge>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {step.sideEffectStatus ? (
                        <Badge variant="warning">
                          副作用：{localizeStatus(step.sideEffectStatus)}
                        </Badge>
                      ) : null}
                      {step.attempt != null ? (
                        <Badge variant="outline" className="font-mono tabular-nums">
                          第 {step.attempt} 次尝试
                        </Badge>
                      ) : null}
                      <StatusBadge status={step.status} />
                    </div>
                  </div>

                  {step.createTime ? (
                    <div className="text-[11px] text-ink-muted tabular-nums">
                      {formatTime(step.createTime, { includeSeconds: true })}
                    </div>
                  ) : null}

                  {step.output ? (
                    <pre className="max-h-40 overflow-auto rounded-[var(--radius-sm)] border border-line bg-surface-subtle/60 p-2.5 font-mono text-[11px] leading-relaxed text-ink-secondary">
                      {step.output}
                    </pre>
                  ) : null}

                  {step.errorMsg ? (
                    <InlineAlert variant="danger">{step.errorMsg}</InlineAlert>
                  ) : null}
                </div>
              )
            })}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

import { ChevronDown, ChevronUp, Eye, Radio, X } from 'lucide-react'
import { useState } from 'react'
import type { WorkflowRunEvent } from '@/api/workflow'
import { Badge, Button, StatusBadge, Tooltip } from '@/components/ui'
import { formatTime } from '@/utils/format'

export interface WorkflowLiveEventsPanelProps {
  runId: number
  events: WorkflowRunEvent[]
  onInspectSteps: () => void
  onClose: () => void
}

export function WorkflowLiveEventsPanel({
  runId,
  events,
  onInspectSteps,
  onClose,
}: WorkflowLiveEventsPanelProps) {
  const [collapsed, setCollapsed] = useState(false)

  return (
    <div className="shrink-0 border-t border-line bg-surface">
      <div className="flex items-center justify-between gap-2 px-3 py-1.5">
        <div className="flex min-w-0 items-center gap-2">
          <Radio className="h-3.5 w-3.5 shrink-0 text-primary-text" aria-hidden="true" />
          <span className="truncate text-xs font-semibold text-ink tabular-nums">
            实时事件流（Run #{runId}）
          </span>
          <Badge variant="secondary" className="font-mono tabular-nums">
            {events.length} 条
          </Badge>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <Button variant="ghost" size="xs" onClick={onInspectSteps}>
            <Eye className="h-3.5 w-3.5" aria-hidden="true" />
            步骤明细
          </Button>
          <Tooltip content={collapsed ? '展开事件流' : '收起事件流'} side="top">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={collapsed ? '展开事件流' : '收起事件流'}
              onClick={() => setCollapsed((prev) => !prev)}
            >
              {collapsed ? (
                <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </Button>
          </Tooltip>
          <Tooltip content="关闭事件面板" side="top">
            <Button variant="ghost" size="icon-sm" aria-label="关闭事件面板" onClick={onClose}>
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          </Tooltip>
        </div>
      </div>

      {!collapsed ? (
        <div className="max-h-36 overflow-y-auto border-t border-line bg-surface-subtle/40 px-3 py-2 font-mono text-xs">
          {events.length === 0 ? (
            <div className="py-2 text-ink-muted">等待服务端推送运行事件…</div>
          ) : (
            <div className="space-y-1">
              {events.map((evt) => (
                <div
                  key={`${evt.runId}-${evt.sequence}`}
                  className="flex flex-wrap items-center gap-2 py-0.5"
                >
                  <span className="text-ink-muted tabular-nums">#{evt.sequence}</span>
                  <Badge variant="outline" className="font-mono text-[10px]">
                    {evt.type}
                  </Badge>
                  {evt.status ? <StatusBadge status={evt.status} /> : null}
                  {evt.timestamp ? (
                    <span className="ml-auto text-[11px] text-ink-muted tabular-nums">
                      {formatTime(evt.timestamp, { includeSeconds: true })}
                    </span>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </div>
      ) : null}
    </div>
  )
}

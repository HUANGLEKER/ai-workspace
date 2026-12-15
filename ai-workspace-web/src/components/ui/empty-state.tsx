import { cn } from '@/lib/cn'
import { Inbox } from 'lucide-react'
import type { ReactNode } from 'react'

export interface EmptyStateProps {
  icon?: ReactNode
  title: string
  description?: string
  action?: ReactNode
  compact?: boolean
  className?: string
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  compact = false,
  className,
}: EmptyStateProps) {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center text-center',
        compact ? 'gap-2 py-8 px-4' : 'gap-3 py-12 px-6',
        className,
      )}
    >
      <div className="flex h-9 w-9 items-center justify-center rounded-[var(--radius-control)] border border-line bg-surface-subtle text-ink-muted">
        {icon ?? <Inbox className="h-4 w-4" aria-hidden="true" />}
      </div>
      <div className="space-y-1 max-w-sm">
        <p className="text-sm font-medium text-ink">{title}</p>
        {description ? <p className="text-xs leading-5 text-ink-muted">{description}</p> : null}
      </div>
      {action ? <div className="mt-1">{action}</div> : null}
    </div>
  )
}

import { cn } from '@/lib/cn'
import type { ReactNode } from 'react'

export function PageShell({
  children,
  className,
}: {
  children: ReactNode
  className?: string
}) {
  return (
    <div className={cn('mx-auto flex w-full max-w-7xl flex-col gap-6 p-6', className)}>
      {children}
    </div>
  )
}

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string
  description?: string
  actions?: ReactNode
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div className="space-y-1">
        <h1 className="text-xl font-semibold tracking-tight text-ink">{title}</h1>
        {description ? <p className="text-sm text-ink-muted">{description}</p> : null}
      </div>
      {actions ? <div className="flex items-center gap-2">{actions}</div> : null}
    </div>
  )
}

export interface StatItem {
  key: string
  label: string
  value: string | number
  hint?: string
}

export function StatStrip({ items }: { items: StatItem[] }) {
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {items.map((item) => (
        <div
          key={item.key}
          className="rounded-[var(--radius-panel)] border border-line bg-surface p-4 shadow-[var(--shadow-panel)]"
        >
          <div className="text-xs font-medium text-ink-muted">{item.label}</div>
          <div className="mt-2 text-2xl font-semibold tabular-nums text-ink">{item.value}</div>
          {item.hint ? <div className="mt-1 text-xs text-ink-muted">{item.hint}</div> : null}
        </div>
      ))}
    </div>
  )
}

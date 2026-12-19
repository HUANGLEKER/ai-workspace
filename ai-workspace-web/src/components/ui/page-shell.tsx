import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { type PageWidth, pageWidths } from '@/styles/design'
import { Skeleton } from './skeleton'

export interface PageShellProps {
  children: ReactNode
  width?: PageWidth
  className?: string
}

export function PageShell({ children, width = 'wide', className }: PageShellProps) {
  return (
    <div
      className={cn('mx-auto flex w-full flex-col gap-5 p-4 md:p-5', pageWidths[width], className)}
    >
      {children}
    </div>
  )
}

export interface PageHeaderProps {
  title: string
  description?: string
  actions?: ReactNode
  divided?: boolean
  className?: string
}

export function PageHeader({
  title,
  description,
  actions,
  divided = false,
  className,
}: PageHeaderProps) {
  return (
    <div
      className={cn(
        'flex flex-wrap items-start justify-between gap-3',
        divided && 'border-b border-line pb-4',
        className,
      )}
    >
      <div className="min-w-0 space-y-1">
        <h1 className="text-lg font-semibold leading-6 tracking-tight text-ink">{title}</h1>
        {description ? <p className="text-[13px] leading-5 text-ink-muted">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  )
}

export interface StatItem {
  key: string
  label: string
  value: string | number
  hint?: string
  tone?: 'default' | 'primary' | 'success' | 'warning' | 'danger' | 'info'
}

const statToneValueClass: Record<NonNullable<StatItem['tone']>, string> = {
  default: 'text-ink',
  primary: 'text-primary-text',
  success: 'text-success',
  warning: 'text-warning',
  danger: 'text-danger',
  info: 'text-info',
}

export interface StatStripProps {
  items: StatItem[]
  loading?: boolean
  skeletonCount?: number
  columns?: 2 | 3 | 4
  className?: string
}

function resolveStatGridCols(itemCount: number, maxColumns: 2 | 3 | 4): string {
  const effective = Math.min(Math.max(itemCount, 1), maxColumns)
  if (effective === 1) return 'grid-cols-1'
  if (effective === 2) return 'grid-cols-1 sm:grid-cols-2'
  if (effective === 3) return 'grid-cols-1 sm:grid-cols-3'
  return 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4'
}

export function StatStrip({
  items,
  loading = false,
  skeletonCount,
  columns = 4,
  className,
}: StatStripProps) {
  if (loading) {
    const count = skeletonCount ?? (items.length > 0 ? items.length : columns)
    const gridCols = resolveStatGridCols(count, columns)
    const placeholders = Array.from({ length: count }, (_, i) => `stat-skeleton-${i}`)
    return (
      <div className={cn('grid gap-4', gridCols, className)} aria-busy="true">
        {placeholders.map((slotKey) => (
          <div
            key={slotKey}
            className="rounded-[var(--radius-panel)] border border-line bg-surface p-4"
          >
            <Skeleton className="h-3.5 w-20" />
            <Skeleton className="mt-2.5 h-7 w-24" />
            <Skeleton className="mt-2 h-3 w-28" />
          </div>
        ))}
      </div>
    )
  }

  const gridCols = resolveStatGridCols(items.length, columns)

  return (
    <div className={cn('grid gap-4', gridCols, className)}>
      {items.map((item) => (
        <div
          key={item.key}
          className="rounded-[var(--radius-panel)] border border-line bg-surface p-4"
        >
          <div className="text-xs font-medium text-ink-muted">{item.label}</div>
          <div
            className={cn(
              'mt-1.5 text-2xl font-semibold leading-[30px] tracking-tight tabular-nums',
              statToneValueClass[item.tone ?? 'default'],
            )}
          >
            {item.value}
          </div>
          {item.hint ? <div className="mt-1 text-xs text-ink-muted">{item.hint}</div> : null}
        </div>
      ))}
    </div>
  )
}

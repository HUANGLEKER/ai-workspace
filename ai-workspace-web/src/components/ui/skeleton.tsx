import { cn } from '@/lib/cn'
import type { HTMLAttributes } from 'react'

export interface SkeletonProps extends HTMLAttributes<HTMLDivElement> {}

export function Skeleton({ className, ...props }: SkeletonProps) {
  return (
    <div
      aria-hidden="true"
      className={cn('animate-pulse rounded-[var(--radius-sm)] bg-surface-subtle', className)}
      {...props}
    />
  )
}

export function SkeletonRows({
  rows = 4,
  className,
}: {
  rows?: number
  className?: string
}) {
  const slots = Array.from({ length: rows }, (_, i) => ({
    key: `sk-row-${i}`,
    isLast: i === rows - 1,
  }))
  return (
    <div className={cn('space-y-2.5', className)} aria-hidden="true">
      {slots.map((slot) => (
        <Skeleton key={slot.key} className={cn('h-4', slot.isLast ? 'w-2/3' : 'w-full')} />
      ))}
    </div>
  )
}

export function SkeletonCards({
  count = 3,
  columns = 3,
  className,
}: {
  count?: number
  columns?: 2 | 3 | 4
  className?: string
}) {
  const gridCols =
    columns === 2
      ? 'sm:grid-cols-2'
      : columns === 4
        ? 'sm:grid-cols-2 lg:grid-cols-4'
        : 'sm:grid-cols-2 lg:grid-cols-3'

  const slots = Array.from({ length: count }, (_, i) => `sk-card-${i}`)

  return (
    <div className={cn('grid grid-cols-1 gap-4', gridCols, className)} aria-hidden="true">
      {slots.map((slotKey) => (
        <div
          key={slotKey}
          className="space-y-3 rounded-[var(--radius-panel)] border border-line bg-surface p-4"
        >
          <Skeleton className="h-4 w-1/2" />
          <Skeleton className="h-3 w-full" />
          <Skeleton className="h-3 w-4/5" />
        </div>
      ))}
    </div>
  )
}

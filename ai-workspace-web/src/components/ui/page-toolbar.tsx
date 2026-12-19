import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'

export interface PageToolbarProps {
  left?: ReactNode
  right?: ReactNode
  children?: ReactNode
  className?: string
}

export function PageToolbar({ left, right, children, className }: PageToolbarProps) {
  if (left || right) {
    return (
      <div className={cn('flex flex-wrap items-center justify-between gap-2', className)}>
        <div className="flex flex-wrap items-center gap-2">{left}</div>
        <div className="flex flex-wrap items-center gap-2">{right}</div>
      </div>
    )
  }

  return (
    <div className={cn('flex flex-wrap items-center justify-between gap-2', className)}>
      {children}
    </div>
  )
}

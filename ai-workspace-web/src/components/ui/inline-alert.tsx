import { AlertCircle, AlertTriangle, CheckCircle2, Info } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'

export type InlineAlertVariant = 'info' | 'warning' | 'danger' | 'success'

const alertStyles: Record<InlineAlertVariant, string> = {
  info: 'border-info/25 bg-info-bg text-ink',
  warning: 'border-warning/25 bg-warning-bg text-ink',
  danger: 'border-danger/25 bg-danger-bg text-ink',
  success: 'border-success/25 bg-success-bg text-ink',
}

const iconStyles: Record<InlineAlertVariant, string> = {
  info: 'text-info',
  warning: 'text-warning',
  danger: 'text-danger',
  success: 'text-success',
}

const alertIcons = {
  info: Info,
  warning: AlertTriangle,
  danger: AlertCircle,
  success: CheckCircle2,
} as const

export interface InlineAlertProps {
  variant?: InlineAlertVariant
  title?: string
  children: ReactNode
  action?: ReactNode
  className?: string
}

export function InlineAlert({
  variant = 'info',
  title,
  children,
  action,
  className,
}: InlineAlertProps) {
  const Icon = alertIcons[variant]
  const role = variant === 'danger' || variant === 'warning' ? 'alert' : 'status'

  return (
    <div
      role={role}
      className={cn(
        'flex items-start gap-2.5 rounded-[var(--radius-control)] border px-3 py-2.5 text-xs leading-5',
        alertStyles[variant],
        className,
      )}
    >
      <Icon className={cn('mt-0.5 h-4 w-4 shrink-0', iconStyles[variant])} aria-hidden="true" />
      <div className="min-w-0 flex-1 space-y-0.5">
        {title ? <div className="font-semibold text-ink">{title}</div> : null}
        <div className="text-ink-secondary">{children}</div>
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  )
}

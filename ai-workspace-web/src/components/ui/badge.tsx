import { cva, type VariantProps } from 'class-variance-authority'
import type { HTMLAttributes } from 'react'
import { cn } from '@/lib/cn'

export const badgeVariants = cva(
  'inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[var(--radius-sm)] px-2 py-0.5 text-[11px] font-medium leading-4 transition-colors',
  {
    variants: {
      variant: {
        default: 'bg-accent text-accent-fg',
        primary: 'bg-primary text-primary-fg',
        secondary: 'bg-surface-subtle text-ink-secondary',
        success: 'bg-success-bg text-success',
        warning: 'bg-warning-bg text-warning',
        danger: 'bg-danger-bg text-danger',
        info: 'bg-info-bg text-info',
        outline: 'border border-line bg-transparent text-ink-secondary',
      },
      pill: {
        true: 'rounded-full',
        false: '',
      },
    },
    defaultVariants: {
      variant: 'default',
      pill: false,
    },
  },
)

const dotColors: Record<NonNullable<VariantProps<typeof badgeVariants>['variant']>, string> = {
  default: 'bg-primary',
  primary: 'bg-primary-fg',
  secondary: 'bg-ink-muted',
  success: 'bg-success',
  warning: 'bg-warning',
  danger: 'bg-danger',
  info: 'bg-info',
  outline: 'bg-ink-muted',
}

export interface BadgeProps
  extends HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {
  dot?: boolean
}

export function Badge({ className, variant, pill, dot = false, children, ...props }: BadgeProps) {
  const resolvedVariant = variant ?? 'default'
  return (
    <span className={cn(badgeVariants({ variant: resolvedVariant, pill, className }))} {...props}>
      {dot ? (
        <span
          aria-hidden="true"
          className={cn('h-1.5 w-1.5 shrink-0 rounded-full', dotColors[resolvedVariant])}
        />
      ) : null}
      {children}
    </span>
  )
}

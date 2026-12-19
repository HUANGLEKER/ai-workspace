import type { ComponentProps } from 'react'
import { cn } from '@/lib/cn'

export interface InputProps extends Omit<ComponentProps<'input'>, 'size'> {
  size?: 'sm' | 'md'
  invalid?: boolean
}

export function Input({
  className,
  type = 'text',
  size = 'md',
  invalid = false,
  ...props
}: InputProps) {
  const isInvalid = Boolean(
    invalid || props['aria-invalid'] === true || props['aria-invalid'] === 'true',
  )
  return (
    <input
      type={type}
      aria-invalid={isInvalid || undefined}
      className={cn(
        'flex w-full rounded-[var(--radius-control)] border border-line bg-surface text-ink placeholder:text-ink-muted transition-colors duration-[var(--duration-fast)] hover:border-line-strong focus-visible:border-[var(--c-focus-ring)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--c-focus-ring)]/20 disabled:cursor-not-allowed disabled:opacity-45',
        size === 'sm' ? 'h-8 px-2.5 text-xs' : 'h-9 px-3 py-1.5 text-[13.5px]',
        isInvalid &&
          'border-danger hover:border-danger focus-visible:border-danger focus-visible:ring-danger/20',
        className,
      )}
      {...props}
    />
  )
}

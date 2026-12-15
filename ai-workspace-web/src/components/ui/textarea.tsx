import { cn } from '@/lib/cn'
import type { ComponentProps } from 'react'

export interface TextareaProps extends ComponentProps<'textarea'> {
  invalid?: boolean
}

export function Textarea({ className, invalid = false, ...props }: TextareaProps) {
  const isInvalid = Boolean(
    invalid || props['aria-invalid'] === true || props['aria-invalid'] === 'true',
  )
  return (
    <textarea
      aria-invalid={isInvalid || undefined}
      className={cn(
        'flex min-h-[84px] w-full rounded-[var(--radius-control)] border border-line bg-surface px-3 py-2 text-[13.5px] leading-5 text-ink placeholder:text-ink-muted transition-colors duration-[var(--duration-fast)] hover:border-line-strong focus-visible:border-[var(--c-focus-ring)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--c-focus-ring)]/20 disabled:cursor-not-allowed disabled:opacity-45',
        isInvalid &&
          'border-danger hover:border-danger focus-visible:border-danger focus-visible:ring-danger/20',
        className,
      )}
      {...props}
    />
  )
}

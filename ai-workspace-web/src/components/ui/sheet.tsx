import * as DialogPrimitive from '@radix-ui/react-dialog'
import { X } from 'lucide-react'
import type { HTMLAttributes, ReactNode } from 'react'
import { cn } from '@/lib/cn'

export const Sheet = DialogPrimitive.Root
export const SheetTrigger = DialogPrimitive.Trigger
export const SheetClose = DialogPrimitive.Close

export interface SheetContentProps extends DialogPrimitive.DialogContentProps {
  side?: 'left' | 'right'
  showClose?: boolean
  children: ReactNode
}

export function SheetContent({
  side = 'right',
  showClose = true,
  className,
  children,
  ...props
}: SheetContentProps) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="ui-overlay-enter fixed inset-0 z-50 bg-[var(--c-overlay)]" />
      <DialogPrimitive.Content
        className={cn(
          'fixed top-0 bottom-0 z-50 flex w-80 max-w-[90vw] flex-col bg-surface text-ink shadow-[var(--shadow-dialog)] focus:outline-none',
          side === 'left'
            ? 'ui-sheet-enter-left left-0 border-r border-line'
            : 'ui-sheet-enter-right right-0 border-l border-line',
          className,
        )}
        {...props}
      >
        {children}
        {showClose ? (
          <DialogPrimitive.Close
            aria-label="关闭抽屉"
            className="absolute right-3 top-3 rounded-[var(--radius-sm)] p-1.5 text-ink-muted transition-colors hover:bg-surface-hover hover:text-ink cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </DialogPrimitive.Close>
        ) : null}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  )
}

export function SheetHeader({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn('shrink-0 border-b border-line px-4 py-3.5 pr-10 space-y-0.5', className)}
      {...props}
    />
  )
}

export function SheetTitle({ className, ...props }: DialogPrimitive.DialogTitleProps) {
  return (
    <DialogPrimitive.Title
      className={cn('text-sm font-semibold tracking-tight text-ink', className)}
      {...props}
    />
  )
}

export function SheetDescription({ className, ...props }: DialogPrimitive.DialogDescriptionProps) {
  return (
    <DialogPrimitive.Description className={cn('text-xs text-ink-muted', className)} {...props} />
  )
}

export function SheetBody({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('min-h-0 flex-1 overflow-y-auto p-4', className)} {...props} />
}

export function SheetFooter({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'shrink-0 flex items-center justify-end gap-2 border-t border-line bg-surface-subtle/50 px-4 py-3',
        className,
      )}
      {...props}
    />
  )
}

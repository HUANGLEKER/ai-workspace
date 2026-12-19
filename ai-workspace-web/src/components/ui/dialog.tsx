import * as DialogPrimitive from '@radix-ui/react-dialog'
import { X } from 'lucide-react'
import { type HTMLAttributes, type ReactNode, useRef } from 'react'
import { cn } from '@/lib/cn'

export const Dialog = DialogPrimitive.Root
export const DialogTrigger = DialogPrimitive.Trigger
export const DialogClose = DialogPrimitive.Close

export type DialogSize = 'sm' | 'md' | 'lg' | 'xl' | 'full'

const dialogSizeClasses: Record<DialogSize, string> = {
  sm: 'max-w-md',
  md: 'max-w-lg',
  lg: 'max-w-2xl',
  xl: 'max-w-4xl',
  full: 'max-w-[calc(100vw-2rem)]',
}

export interface DialogContentProps extends DialogPrimitive.DialogContentProps {
  size?: DialogSize
  showClose?: boolean
  preventOutsideClose?: boolean
  children: ReactNode
}

function DialogContentInner({
  className,
  size = 'md',
  showClose = true,
  preventOutsideClose = false,
  onCloseAutoFocus,
  onEscapeKeyDown,
  onPointerDownOutside,
  onInteractOutside,
  children,
  ...props
}: DialogContentProps) {
  const restoreFocusRef = useRef<HTMLElement | null | undefined>(undefined)
  if (restoreFocusRef.current === undefined) {
    const active = typeof document !== 'undefined' ? document.activeElement : null
    restoreFocusRef.current =
      active instanceof HTMLElement && active !== document.body ? active : null
  }

  return (
    <>
      <DialogPrimitive.Overlay className="ui-overlay-enter fixed inset-0 z-50 bg-[var(--c-overlay)]" />
      <DialogPrimitive.Content
        className={cn(
          'ui-dialog-enter fixed left-1/2 top-1/2 z-50 max-h-[88vh] w-[calc(100vw-2rem)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-[var(--radius-dialog)] border border-line bg-surface-raised p-5 text-ink shadow-[var(--shadow-dialog)] focus:outline-none',
          dialogSizeClasses[size],
          className,
        )}
        onEscapeKeyDown={(e) => {
          onEscapeKeyDown?.(e)
          if (preventOutsideClose) e.preventDefault()
        }}
        onPointerDownOutside={(e) => {
          onPointerDownOutside?.(e)
          if (preventOutsideClose) e.preventDefault()
        }}
        onInteractOutside={(e) => {
          onInteractOutside?.(e)
          if (preventOutsideClose) e.preventDefault()
        }}
        onCloseAutoFocus={(e) => {
          onCloseAutoFocus?.(e)
          if (e.defaultPrevented) return
          const target = restoreFocusRef.current
          if (target?.isConnected && target !== document.body) {
            e.preventDefault()
            target.focus()
          }
        }}
        {...props}
      >
        {children}
        {showClose ? (
          <DialogPrimitive.Close
            aria-label="关闭弹窗"
            className="absolute right-3.5 top-3.5 rounded-[var(--radius-sm)] p-1 text-ink-muted transition-colors hover:bg-surface-hover hover:text-ink cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </DialogPrimitive.Close>
        ) : null}
      </DialogPrimitive.Content>
    </>
  )
}

export function DialogContent(props: DialogContentProps) {
  return (
    <DialogPrimitive.Portal>
      <DialogContentInner {...props} />
    </DialogPrimitive.Portal>
  )
}

export function DialogHeader({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('mb-4 space-y-1 pr-7', className)} {...props} />
}

export function DialogTitle({ className, ...props }: DialogPrimitive.DialogTitleProps) {
  return (
    <DialogPrimitive.Title
      className={cn('text-sm font-semibold tracking-tight text-ink', className)}
      {...props}
    />
  )
}

export function DialogDescription({ className, ...props }: DialogPrimitive.DialogDescriptionProps) {
  return (
    <DialogPrimitive.Description
      className={cn('text-xs leading-5 text-ink-muted', className)}
      {...props}
    />
  )
}

export function DialogFooter({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('mt-5 flex flex-wrap justify-end gap-2', className)} {...props} />
}

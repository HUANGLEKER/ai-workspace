import { cn } from '@/lib/cn'
import * as TooltipPrimitive from '@radix-ui/react-tooltip'
import { type ReactNode, createContext, useContext } from 'react'

const TooltipProviderContext = createContext(false)

export function TooltipProvider({
  delayDuration = 240,
  skipDelayDuration = 120,
  children,
  ...props
}: TooltipPrimitive.TooltipProviderProps) {
  return (
    <TooltipProviderContext.Provider value={true}>
      <TooltipPrimitive.Provider
        delayDuration={delayDuration}
        skipDelayDuration={skipDelayDuration}
        {...props}
      >
        {children}
      </TooltipPrimitive.Provider>
    </TooltipProviderContext.Provider>
  )
}

export const TooltipRoot = TooltipPrimitive.Root
export const TooltipTrigger = TooltipPrimitive.Trigger

export function TooltipContent({
  className,
  sideOffset = 6,
  ...props
}: TooltipPrimitive.TooltipContentProps) {
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Content
        sideOffset={sideOffset}
        className={cn(
          'z-50 overflow-hidden rounded-[var(--radius-sm)] bg-ink px-2 py-1 text-xs font-medium text-canvas shadow-[var(--shadow-popover)] select-none',
          className,
        )}
        {...props}
      />
    </TooltipPrimitive.Portal>
  )
}

export interface TooltipProps {
  content: ReactNode
  children: ReactNode
  side?: 'top' | 'right' | 'bottom' | 'left'
  align?: 'start' | 'center' | 'end'
  sideOffset?: number
  delayDuration?: number
  disabled?: boolean
  className?: string
}

export function Tooltip({
  content,
  children,
  side = 'top',
  align = 'center',
  sideOffset = 6,
  delayDuration,
  disabled = false,
  className,
}: TooltipProps) {
  const hasProvider = useContext(TooltipProviderContext)

  if (disabled || content === null || content === undefined || content === '') {
    return <>{children}</>
  }

  const node = (
    <TooltipPrimitive.Root delayDuration={delayDuration}>
      <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
      <TooltipContent side={side} align={align} sideOffset={sideOffset} className={className}>
        {content}
      </TooltipContent>
    </TooltipPrimitive.Root>
  )

  return hasProvider ? node : <TooltipProvider>{node}</TooltipProvider>
}

import * as TabsPrimitive from '@radix-ui/react-tabs'
import { createContext, useContext } from 'react'
import { cn } from '@/lib/cn'

export type TabsVariant = 'pill' | 'underline'

const TabsVariantContext = createContext<TabsVariant>('pill')

export const Tabs = TabsPrimitive.Root

export interface TabsListProps extends TabsPrimitive.TabsListProps {
  variant?: TabsVariant
}

export function TabsList({ className, variant = 'pill', ...props }: TabsListProps) {
  return (
    <TabsVariantContext.Provider value={variant}>
      <TabsPrimitive.List
        className={cn(
          variant === 'underline'
            ? 'inline-flex items-center gap-1 border-b border-line text-ink-muted'
            : 'inline-flex items-center gap-0.5 rounded-[var(--radius-control)] border border-line bg-surface-subtle p-0.5 text-ink-muted',
          className,
        )}
        {...props}
      />
    </TabsVariantContext.Provider>
  )
}

export function TabsTrigger({ className, ...props }: TabsPrimitive.TabsTriggerProps) {
  const variant = useContext(TabsVariantContext)
  return (
    <TabsPrimitive.Trigger
      className={cn(
        variant === 'underline'
          ? 'relative inline-flex items-center justify-center gap-1.5 whitespace-nowrap px-3 py-2 text-xs font-medium transition-colors duration-[var(--duration-fast)] cursor-pointer hover:text-ink data-[state=active]:text-ink after:absolute after:inset-x-0 after:-bottom-px after:h-0.5 after:rounded-full after:bg-transparent data-[state=active]:after:bg-primary'
          : 'inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-[var(--radius-sm)] border border-transparent px-3 py-1.5 text-xs font-medium transition-colors duration-[var(--duration-fast)] cursor-pointer hover:text-ink data-[state=active]:border-line/80 data-[state=active]:bg-surface-raised data-[state=active]:text-ink',
        className,
      )}
      {...props}
    />
  )
}

export function TabsContent({ className, ...props }: TabsPrimitive.TabsContentProps) {
  return (
    <TabsPrimitive.Content
      className={cn('mt-4 focus-visible:outline-none', className)}
      {...props}
    />
  )
}

import { useAuthStore } from '@/stores/auth'
import * as Dialog from '@radix-ui/react-dialog'
import { useNavigate } from '@tanstack/react-router'
import { Search } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { getVisibleDomains } from './navigation'

interface CommandPaletteProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function CommandPalette({ open, onOpenChange }: CommandPaletteProps) {
  const [query, setQuery] = useState('')
  const isAdmin = useAuthStore((s) => s.isAdmin)
  const navigate = useNavigate()

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        onOpenChange(!open)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onOpenChange])

  const items = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    const all = getVisibleDomains(isAdmin).flatMap((domain) =>
      domain.items.map((item) => ({ ...item, domainLabel: domain.label })),
    )
    if (!keyword) return all
    return all.filter(
      (item) =>
        item.title.toLowerCase().includes(keyword) ||
        item.domainLabel.toLowerCase().includes(keyword) ||
        item.path.toLowerCase().includes(keyword),
    )
  }, [isAdmin, query])

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) setQuery('')
        onOpenChange(next)
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px]" />
        <Dialog.Content
          aria-describedby={undefined}
          className="fixed left-1/2 top-[18%] z-50 w-[min(92vw,540px)] -translate-x-1/2 overflow-hidden rounded-[var(--radius-panel)] border border-line bg-surface shadow-[var(--shadow-float)] focus:outline-none"
        >
          <Dialog.Title className="sr-only">全局命令面板</Dialog.Title>
          <div className="flex items-center gap-2 border-b border-line px-4 py-3">
            <Search className="h-4 w-4 shrink-0 text-ink-muted" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索页面、功能或路由路径…"
              className="w-full bg-transparent text-sm text-ink placeholder:text-ink-muted/70 focus:outline-none"
            />
            <kbd className="rounded border border-line bg-surface-sunken px-1.5 py-0.5 text-[10px] text-ink-muted">
              ESC
            </kbd>
          </div>
          <div className="max-h-80 overflow-y-auto p-2">
            {items.length === 0 ? (
              <div className="py-8 text-center text-sm text-ink-muted">未找到匹配的页面</div>
            ) : (
              items.map((item) => {
                const Icon = item.icon
                return (
                  <button
                    key={item.path}
                    type="button"
                    onClick={() => {
                      onOpenChange(false)
                      void navigate({ to: item.path })
                    }}
                    className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm text-ink transition-colors hover:bg-surface-sunken cursor-pointer"
                  >
                    <span className="flex items-center gap-2.5">
                      <Icon className="h-4 w-4 text-ink-muted" />
                      <span>{item.title}</span>
                    </span>
                    <span className="text-xs text-ink-muted">{item.domainLabel}</span>
                  </button>
                )
              })
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

import * as Dialog from '@radix-ui/react-dialog'
import { useNavigate } from '@tanstack/react-router'
import {
  CornerDownLeft,
  LogOut,
  type LucideIcon,
  Monitor,
  Moon,
  Search,
  Sun,
  User,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { cn } from '@/lib/cn'
import { useAuthStore } from '@/stores/auth'
import { useThemeStore } from '@/stores/theme'
import { getVisibleDomains } from './navigation'

interface CommandPaletteProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onLogout?: () => void
}

interface PaletteEntry {
  id: string
  group: string
  title: string
  hint: string
  icon: LucideIcon
  danger?: boolean
  keywords: string
  onSelect: () => void
}

export function CommandPalette({ open, onOpenChange, onLogout }: CommandPaletteProps) {
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const listRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  const isAdmin = useAuthStore((s) => s.isAdmin)
  const preference = useThemeStore((s) => s.preference)
  const cycleTheme = useThemeStore((s) => s.cycle)
  const navigate = useNavigate()

  const closePalette = useCallback(() => {
    setQuery('')
    setActiveIndex(0)
    onOpenChange(false)
  }, [onOpenChange])

  useEffect(() => {
    if (!open) {
      setQuery('')
      setActiveIndex(0)
    }
  }, [open])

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

  const allEntries = useMemo<PaletteEntry[]>(() => {
    const pageEntries: PaletteEntry[] = getVisibleDomains(isAdmin).flatMap((domain) =>
      domain.items.map((item) => ({
        id: `route:${item.path}`,
        group: domain.label,
        title: item.title,
        hint: item.path,
        icon: item.icon,
        keywords: `${item.title} ${domain.label} ${item.path}`.toLowerCase(),
        onSelect: () => {
          closePalette()
          void navigate({ to: item.path })
        },
      })),
    )

    const ThemeIcon = preference === 'dark' ? Moon : preference === 'light' ? Sun : Monitor
    const nextThemeLabel =
      preference === 'light' ? '暗色主题' : preference === 'dark' ? '跟随系统' : '亮色主题'

    const quickActions: PaletteEntry[] = [
      {
        id: 'action:theme',
        group: '快捷操作',
        title: `切换主题（下一模式：${nextThemeLabel}）`,
        hint: '主题',
        icon: ThemeIcon,
        keywords: '切换主题 亮色 暗色 跟随系统 theme dark light',
        onSelect: () => {
          cycleTheme()
          closePalette()
        },
      },
      {
        id: 'action:profile',
        group: '快捷操作',
        title: '个人信息与安全设置',
        hint: '/profile',
        icon: User,
        keywords: '个人信息 密码 账号 profile account',
        onSelect: () => {
          closePalette()
          void navigate({ to: '/profile' })
        },
      },
    ]

    if (onLogout) {
      quickActions.push({
        id: 'action:logout',
        group: '快捷操作',
        title: '退出登录',
        hint: '账号',
        icon: LogOut,
        danger: true,
        keywords: '退出登录 注销 logout signout',
        onSelect: () => {
          closePalette()
          onLogout()
        },
      })
    }

    return [...pageEntries, ...quickActions]
  }, [isAdmin, preference, cycleTheme, navigate, closePalette, onLogout])

  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    if (!keyword) return allEntries
    return allEntries.filter((entry) => entry.keywords.includes(keyword))
  }, [allEntries, query])

  const grouped = useMemo(() => {
    const map = new Map<string, Array<PaletteEntry & { flatIndex: number }>>()
    filtered.forEach((entry, flatIndex) => {
      const list = map.get(entry.group) ?? []
      list.push({ ...entry, flatIndex })
      map.set(entry.group, list)
    })
    return Array.from(map.entries())
  }, [filtered])

  const safeActiveIndex = filtered.length > 0 ? Math.min(activeIndex, filtered.length - 1) : 0

  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>(
      `[data-palette-index="${safeActiveIndex}"]`,
    )
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest' })
    }
  }, [safeActiveIndex])

  function handleInputKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (filtered.length === 0) return
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActiveIndex((prev) => (prev + 1) % filtered.length)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActiveIndex((prev) => (prev - 1 + filtered.length) % filtered.length)
    } else if (e.key === 'Home') {
      e.preventDefault()
      setActiveIndex(0)
    } else if (e.key === 'End') {
      e.preventDefault()
      setActiveIndex(filtered.length - 1)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const current = filtered[safeActiveIndex] ?? filtered[0]
      current?.onSelect()
    }
  }

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          setQuery('')
          setActiveIndex(0)
        }
        onOpenChange(next)
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-[var(--c-overlay)] transition-opacity duration-[var(--duration-fast)] ease-[var(--ease-standard)] starting:opacity-0" />
        <Dialog.Content
          onOpenAutoFocus={(e) => {
            e.preventDefault()
            inputRef.current?.focus()
          }}
          className="fixed left-1/2 top-[15%] z-50 w-[min(92vw,560px)] -translate-x-1/2 overflow-hidden rounded-[var(--radius-dialog)] border border-line bg-surface-raised shadow-[var(--shadow-dialog)] transition-[opacity,translate,scale] duration-[var(--duration-standard)] ease-[var(--ease-standard)] starting:-translate-y-1.5 starting:scale-[0.985] starting:opacity-0 focus:outline-none"
        >
          <Dialog.Title className="sr-only">全局命令面板</Dialog.Title>
          <Dialog.Description className="sr-only">
            使用方向键选择目标页面或快捷操作，按回车键执行。
          </Dialog.Description>

          <div className="flex items-center gap-2.5 border-b border-line bg-surface-raised px-3.5 py-2.5">
            <Search className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden="true" />
            <input
              ref={inputRef}
              aria-label="搜索页面或快捷操作"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value)
                setActiveIndex(0)
              }}
              onKeyDown={handleInputKeyDown}
              placeholder="搜索页面、功能或路由路径…"
              className="w-full bg-transparent text-sm text-ink placeholder:text-ink-muted focus:outline-none"
            />
            {query ? (
              <button
                type="button"
                aria-label="清空搜索"
                onClick={() => {
                  setQuery('')
                  setActiveIndex(0)
                  inputRef.current?.focus()
                }}
                className="inline-flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded-[var(--radius-sm)] text-ink-muted transition-[background-color,color] duration-[var(--duration-fast)] ease-[var(--ease-standard)] hover:bg-surface-hover hover:text-ink"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            ) : null}
            <kbd className="shrink-0 rounded-[var(--radius-sm)] border border-line-strong bg-surface-subtle px-1.5 py-0.5 font-mono text-[10px] leading-none text-ink-muted">
              Esc
            </kbd>
          </div>

          <div ref={listRef} className="max-h-80 overflow-y-auto bg-surface-raised p-1.5">
            {grouped.length === 0 ? (
              <div className="py-10 text-center text-xs text-ink-muted">未找到匹配的页面或操作</div>
            ) : (
              grouped.map(([group, entries], groupIdx) => (
                <div
                  key={group}
                  className={cn(groupIdx > 0 ? 'mt-1.5 border-t border-line pt-1.5' : 'pt-0.5')}
                >
                  <div className="px-2.5 py-1 text-[11px] font-semibold text-ink-muted">
                    {group}
                  </div>
                  <div className="space-y-0.5">
                    {entries.map((entry) => {
                      const Icon = entry.icon
                      const isActive = entry.flatIndex === safeActiveIndex
                      return (
                        <button
                          key={entry.id}
                          type="button"
                          data-palette-index={entry.flatIndex}
                          data-active={isActive ? 'true' : undefined}
                          onMouseEnter={() => setActiveIndex(entry.flatIndex)}
                          onClick={entry.onSelect}
                          className={cn(
                            'flex w-full cursor-pointer items-center justify-between gap-2 rounded-[var(--radius-control)] px-2.5 py-2 text-left text-[13px] transition-[background-color,color] duration-[var(--duration-fast)] ease-[var(--ease-standard)]',
                            isActive
                              ? entry.danger
                                ? 'bg-danger-bg text-danger'
                                : 'bg-accent text-accent-fg'
                              : entry.danger
                                ? 'text-danger hover:bg-danger-bg'
                                : 'text-ink hover:bg-surface-hover',
                          )}
                        >
                          <span className="flex min-w-0 items-center gap-2.5">
                            <Icon
                              className={cn(
                                'h-4 w-4 shrink-0',
                                isActive
                                  ? entry.danger
                                    ? 'text-danger'
                                    : 'text-accent-fg'
                                  : entry.danger
                                    ? 'text-danger'
                                    : 'text-ink-muted',
                              )}
                              aria-hidden="true"
                            />
                            <span className="truncate font-medium">{entry.title}</span>
                          </span>
                          <span className="flex shrink-0 items-center gap-1.5">
                            <span
                              className={cn(
                                'font-mono text-[11px]',
                                isActive
                                  ? entry.danger
                                    ? 'text-danger'
                                    : 'text-accent-fg'
                                  : 'text-ink-muted',
                              )}
                            >
                              {entry.hint}
                            </span>
                            {isActive ? (
                              <CornerDownLeft
                                className={cn(
                                  'h-3 w-3 shrink-0',
                                  entry.danger ? 'text-danger' : 'text-accent-fg',
                                )}
                                aria-hidden="true"
                              />
                            ) : null}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="flex items-center justify-between border-t border-line bg-surface-subtle px-3.5 py-2 text-[11px] text-ink-muted">
            <span className="flex items-center gap-3">
              <span className="inline-flex items-center gap-1">
                <kbd className="rounded-[var(--radius-sm)] border border-line-strong bg-surface px-1 py-0.5 font-mono text-[10px] leading-none text-ink-secondary">
                  ↑↓
                </kbd>
                <span>选择</span>
              </span>
              <span className="inline-flex items-center gap-1">
                <kbd className="rounded-[var(--radius-sm)] border border-line-strong bg-surface px-1 py-0.5 font-mono text-[10px] leading-none text-ink-secondary">
                  Enter
                </kbd>
                <span>打开</span>
              </span>
              <span className="inline-flex items-center gap-1">
                <kbd className="rounded-[var(--radius-sm)] border border-line-strong bg-surface px-1 py-0.5 font-mono text-[10px] leading-none text-ink-secondary">
                  Esc
                </kbd>
                <span>关闭</span>
              </span>
            </span>
            <span className="tabular-nums">共 {filtered.length} 项</span>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

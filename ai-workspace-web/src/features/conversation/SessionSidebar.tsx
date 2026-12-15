import {
  Button,
  EmptyState,
  ErrorState,
  Input,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  Skeleton,
  Tooltip,
} from '@/components/ui'
import { cn } from '@/lib/cn'
import { appShell } from '@/styles/design'
import {
  MessageSquare,
  MessageSquarePlus,
  Pencil,
  Pin,
  Search,
  Star,
  Trash2,
  X,
} from 'lucide-react'
import { type ReactNode, useMemo, useState } from 'react'
import type { ConversationSessionItem } from './types'

export interface SessionSidebarProps<T extends ConversationSessionItem> {
  sessions: T[]
  activeSessionId?: number
  loading?: boolean
  error?: string | null
  onRetry?: () => void
  creating?: boolean
  createDisabled?: boolean
  newButtonLabel: string
  untitledLabel: string
  emptyTitle: string
  emptyDescription?: string
  drawerTitle: string
  drawerDescription?: string
  desktopOpen: boolean
  mobileOpen: boolean
  onMobileOpenChange: (open: boolean) => void
  topSlot?: ReactNode
  onCreate: () => void
  onSelect: (session: T) => void
  onTogglePin: (session: T) => void
  onToggleFavorite: (session: T) => void
  onRenameRequest: (session: T) => void
  onDeleteRequest: (session: T) => void
}

const SESSION_SKELETON_KEYS = ['s-1', 's-2', 's-3', 's-4', 's-5'] as const

export function SessionSidebar<T extends ConversationSessionItem>({
  sessions,
  activeSessionId,
  loading = false,
  error = null,
  onRetry,
  creating = false,
  createDisabled = false,
  newButtonLabel,
  untitledLabel,
  emptyTitle,
  emptyDescription,
  drawerTitle,
  drawerDescription,
  desktopOpen,
  mobileOpen,
  onMobileOpenChange,
  topSlot,
  onCreate,
  onSelect,
  onTogglePin,
  onToggleFavorite,
  onRenameRequest,
  onDeleteRequest,
}: SessionSidebarProps<T>) {
  const [searchQuery, setSearchQuery] = useState('')

  const { pinnedSessions, regularSessions, hasMatches } = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    const filtered = q
      ? sessions.filter((s) => (s.title || untitledLabel).toLowerCase().includes(q))
      : sessions

    const pinned: T[] = []
    const regular: T[] = []
    for (const s of filtered) {
      if (s.pinned) pinned.push(s)
      else regular.push(s)
    }

    return {
      pinnedSessions: pinned,
      regularSessions: regular,
      hasMatches: filtered.length > 0,
    }
  }, [sessions, searchQuery, untitledLabel])

  function handleSelectSession(session: T) {
    onSelect(session)
    onMobileOpenChange(false)
  }

  function renderSessionRow(session: T) {
    const isActive = session.id === activeSessionId
    const displayTitle = session.title || untitledLabel

    return (
      <div
        key={session.id}
        className={cn(
          'group relative flex items-center rounded-[var(--radius-control)] px-2.5 py-1.5 text-[13px] transition-colors duration-[var(--duration-fast)]',
          isActive
            ? 'bg-accent text-accent-fg font-medium'
            : 'text-ink-secondary hover:bg-surface-hover hover:text-ink',
        )}
      >
        {isActive ? (
          <span
            aria-hidden="true"
            className="absolute left-0 top-1.5 bottom-1.5 w-[2px] rounded-r-full bg-primary"
          />
        ) : null}

        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-1.5 py-0.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--c-focus-ring)] rounded-[var(--radius-sm)] cursor-pointer"
          onClick={() => handleSelectSession(session)}
        >
          {session.favorite ? (
            <Star className="h-3 w-3 shrink-0 fill-warning text-warning" aria-hidden="true" />
          ) : null}
          <span className="truncate" title={displayTitle}>
            {displayTitle}
          </span>
        </button>

        <div className="pointer-events-none flex max-w-0 shrink-0 items-center gap-0.5 overflow-hidden opacity-0 transition-opacity duration-[var(--duration-fast)] max-lg:pointer-events-auto max-lg:max-w-[96px] max-lg:pl-1 max-lg:opacity-100 [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:max-w-[96px] [@media(hover:none)]:pl-1 [@media(hover:none)]:opacity-100 group-hover:pointer-events-auto group-hover:max-w-[96px] group-hover:pl-1 group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:max-w-[96px] group-focus-within:pl-1 group-focus-within:opacity-100 focus-within:pointer-events-auto focus-within:max-w-[96px] focus-within:pl-1 focus-within:opacity-100">
          <Tooltip content={session.pinned ? '取消置顶' : '置顶会话'}>
            <button
              type="button"
              aria-label={session.pinned ? '取消置顶' : '置顶会话'}
              className={cn(
                'flex h-5 w-5 shrink-0 items-center justify-center rounded-[var(--radius-sm)] text-ink-muted transition-colors hover:bg-surface hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--c-focus-ring)] cursor-pointer',
                session.pinned && 'text-primary-text',
              )}
              onClick={() => onTogglePin(session)}
            >
              <Pin className="h-3 w-3" aria-hidden="true" />
            </button>
          </Tooltip>
          <Tooltip content={session.favorite ? '取消收藏' : '收藏会话'}>
            <button
              type="button"
              aria-label={session.favorite ? '取消收藏' : '收藏会话'}
              className={cn(
                'flex h-5 w-5 shrink-0 items-center justify-center rounded-[var(--radius-sm)] text-ink-muted transition-colors hover:bg-surface hover:text-warning focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--c-focus-ring)] cursor-pointer',
                session.favorite && 'text-warning',
              )}
              onClick={() => onToggleFavorite(session)}
            >
              <Star
                className={cn('h-3 w-3', session.favorite && 'fill-warning')}
                aria-hidden="true"
              />
            </button>
          </Tooltip>
          <Tooltip content="重命名会话">
            <button
              type="button"
              aria-label="重命名会话"
              className="flex h-5 w-5 shrink-0 items-center justify-center rounded-[var(--radius-sm)] text-ink-muted transition-colors hover:bg-surface hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--c-focus-ring)] cursor-pointer"
              onClick={() => onRenameRequest(session)}
            >
              <Pencil className="h-3 w-3" aria-hidden="true" />
            </button>
          </Tooltip>
          <Tooltip content="删除会话">
            <button
              type="button"
              aria-label="删除会话"
              className="flex h-5 w-5 shrink-0 items-center justify-center rounded-[var(--radius-sm)] text-ink-muted transition-colors hover:bg-danger-bg hover:text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--c-focus-ring)] cursor-pointer"
              onClick={() => onDeleteRequest(session)}
            >
              <Trash2 className="h-3 w-3" aria-hidden="true" />
            </button>
          </Tooltip>
        </div>
      </div>
    )
  }

  const sidebarContent = (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="shrink-0 space-y-2 border-b border-line p-3">
        {topSlot}
        <Button
          size="sm"
          className="w-full"
          loading={creating}
          disabled={createDisabled}
          onClick={() => {
            onCreate()
            onMobileOpenChange(false)
          }}
        >
          <MessageSquarePlus className="h-3.5 w-3.5" aria-hidden="true" />
          {newButtonLabel}
        </Button>
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted"
            aria-hidden="true"
          />
          <Input
            size="sm"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="搜索会话…"
            aria-label="搜索会话"
            className="pl-8 pr-7 bg-surface"
          />
          {searchQuery ? (
            <button
              type="button"
              aria-label="清空搜索"
              onClick={() => setSearchQuery('')}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-[var(--radius-sm)] p-0.5 text-ink-muted hover:bg-surface-hover hover:text-ink cursor-pointer"
            >
              <X className="h-3 w-3" aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {loading ? (
          <div className="space-y-1.5 p-1">
            {SESSION_SKELETON_KEYS.map((key) => (
              <div key={key} className="flex items-center gap-2 px-2 py-2">
                <Skeleton className="h-3.5 w-full bg-surface" />
              </div>
            ))}
          </div>
        ) : error ? (
          <div className="p-1">
            <ErrorState compact title="会话加载失败" message={error} onRetry={onRetry} />
          </div>
        ) : sessions.length === 0 ? (
          <EmptyState
            compact
            icon={<MessageSquare className="h-4 w-4" aria-hidden="true" />}
            title={emptyTitle}
            description={emptyDescription}
          />
        ) : !hasMatches ? (
          <EmptyState
            compact
            icon={<Search className="h-4 w-4" aria-hidden="true" />}
            title="未找到匹配的会话"
            description="请尝试调整搜索关键词"
          />
        ) : (
          <div className="space-y-3">
            {pinnedSessions.length > 0 ? (
              <div className="space-y-0.5">
                <div className="flex items-center justify-between px-2.5 py-1 text-[11px] font-medium text-ink-muted">
                  <span>已置顶</span>
                  <span className="tabular-nums">{pinnedSessions.length}</span>
                </div>
                {pinnedSessions.map(renderSessionRow)}
              </div>
            ) : null}

            {regularSessions.length > 0 ? (
              <div className="space-y-0.5">
                {pinnedSessions.length > 0 ? (
                  <div className="flex items-center justify-between px-2.5 py-1 text-[11px] font-medium text-ink-muted">
                    <span>全部对话</span>
                    <span className="tabular-nums">{regularSessions.length}</span>
                  </div>
                ) : null}
                {regularSessions.map(renderSessionRow)}
              </div>
            ) : null}
          </div>
        )}
      </div>
    </div>
  )

  return (
    <>
      {desktopOpen ? (
        <aside
          aria-label={drawerTitle}
          className={cn(
            'hidden lg:flex shrink-0 flex-col border-r border-line bg-surface-subtle',
            appShell.sessionSidebar,
          )}
        >
          {sidebarContent}
        </aside>
      ) : null}

      <Sheet open={mobileOpen} onOpenChange={onMobileOpenChange}>
        <SheetContent
          side="left"
          className="w-[280px] max-w-[85vw] p-0 bg-surface-subtle"
          {...(!drawerDescription ? { 'aria-describedby': undefined } : {})}
        >
          <SheetHeader className="bg-surface py-3">
            <SheetTitle>{drawerTitle}</SheetTitle>
            {drawerDescription ? <SheetDescription>{drawerDescription}</SheetDescription> : null}
          </SheetHeader>
          {sidebarContent}
        </SheetContent>
      </Sheet>
    </>
  )
}

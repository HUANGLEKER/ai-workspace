import { GitBranch, Search, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { Workflow } from '@/api/workflow'
import {
  EmptyState,
  ErrorState,
  Input,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SkeletonRows,
  Tooltip,
} from '@/components/ui'
import { cn } from '@/lib/cn'
import { appShell } from '@/styles/design'

export interface WorkflowSidebarProps {
  workflows: Workflow[]
  selectedId?: number
  isLoading: boolean
  isError: boolean
  errorMessage?: string | null
  desktopOpen: boolean
  mobileOpen: boolean
  onMobileOpenChange: (open: boolean) => void
  onRetry: () => void
  onSelect: (wf: Workflow) => void
  onRequestDelete: (wf: Workflow) => void
}

export function WorkflowSidebar({
  workflows,
  selectedId,
  isLoading,
  isError,
  errorMessage,
  desktopOpen,
  mobileOpen,
  onMobileOpenChange,
  onRetry,
  onSelect,
  onRequestDelete,
}: WorkflowSidebarProps) {
  const [keyword, setKeyword] = useState('')
  const trimmed = keyword.trim().toLowerCase()
  const filtered = useMemo(
    () =>
      trimmed
        ? workflows.filter(
            (wf) =>
              wf.name.toLowerCase().includes(trimmed) ||
              (wf.description ?? '').toLowerCase().includes(trimmed),
          )
        : workflows,
    [workflows, trimmed],
  )

  function handleSelectWorkflow(wf: Workflow) {
    onSelect(wf)
    onMobileOpenChange(false)
  }

  const listContent = (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="shrink-0 space-y-2 border-b border-line px-3 py-2.5">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-ink">工作流列表</span>
          <span className="text-[11px] font-medium text-ink-muted tabular-nums">
            {workflows.length} 个
          </span>
        </div>
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted"
            aria-hidden="true"
          />
          <Input
            size="sm"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="搜索工作流…"
            aria-label="搜索工作流"
            className="pl-8"
          />
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {isLoading ? (
          <div className="p-2">
            <SkeletonRows rows={5} />
          </div>
        ) : isError ? (
          <ErrorState
            compact
            title="加载工作流失败"
            message={errorMessage}
            onRetry={onRetry}
            className="border-0 bg-transparent"
          />
        ) : filtered.length === 0 ? (
          <EmptyState
            compact
            icon={<GitBranch className="h-4 w-4" aria-hidden="true" />}
            title={trimmed ? '无匹配工作流' : '暂无已保存工作流'}
            description={trimmed ? '请尝试更换搜索关键词' : '点击右上角「新建工作流」开始编排'}
          />
        ) : (
          <div className="space-y-0.5">
            {filtered.map((wf) => {
              const active = selectedId !== undefined && selectedId === wf.id
              return (
                <div
                  key={wf.id ?? wf.name}
                  className={cn(
                    'group relative flex items-center gap-1 rounded-[var(--radius-control)] px-2.5 py-2 text-[13px] transition-colors duration-[var(--duration-fast)]',
                    active
                      ? 'bg-accent font-medium text-accent-fg'
                      : 'text-ink-secondary hover:bg-surface-hover hover:text-ink',
                  )}
                >
                  {active ? (
                    <span
                      aria-hidden="true"
                      className="absolute left-0 top-1/2 h-4 w-0.5 -translate-y-1/2 rounded-r-full bg-primary"
                    />
                  ) : null}
                  <button
                    type="button"
                    className="min-w-0 flex-1 cursor-pointer text-left"
                    onClick={() => handleSelectWorkflow(wf)}
                  >
                    <div className="truncate leading-5">{wf.name}</div>
                    {wf.description ? (
                      <div className="truncate text-[11px] font-normal text-ink-muted">
                        {wf.description}
                      </div>
                    ) : null}
                  </button>
                  {wf.id ? (
                    <Tooltip content="删除工作流" side="right">
                      <button
                        type="button"
                        aria-label={`删除工作流 ${wf.name}`}
                        className="shrink-0 cursor-pointer rounded-[var(--radius-sm)] p-1 text-ink-muted opacity-0 transition-opacity hover:bg-danger-bg hover:text-danger focus-visible:text-danger group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 max-lg:opacity-100 [@media(hover:none)]:opacity-100"
                        onClick={() => onRequestDelete(wf)}
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </Tooltip>
                  ) : null}
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )

  return (
    <>
      {desktopOpen ? (
        <aside
          aria-label="工作流列表"
          className={cn(
            'hidden shrink-0 flex-col border-r border-line bg-surface-subtle/50 lg:flex',
            appShell.workflowSidebar,
          )}
        >
          {listContent}
        </aside>
      ) : null}

      <Sheet open={mobileOpen} onOpenChange={onMobileOpenChange}>
        <SheetContent side="left" className="w-[280px] max-w-[85vw] bg-surface-subtle p-0">
          <SheetHeader className="bg-surface py-3">
            <SheetTitle>工作流列表</SheetTitle>
            <SheetDescription>选择或搜索已保存的工作流定义</SheetDescription>
          </SheetHeader>
          {listContent}
        </SheetContent>
      </Sheet>
    </>
  )
}

import { BookOpen, Eraser, PanelLeft, PanelLeftClose, PanelLeftOpen, Settings2 } from 'lucide-react'
import type { ReactNode } from 'react'
import { Badge, Button, Select, Tooltip } from '@/components/ui'
import { cn } from '@/lib/cn'
import type { ChatModel } from '@/types'

export interface ConversationHeaderProps {
  title: string
  hasActiveSession: boolean
  boundModelName?: string
  newSessionModel: string
  onNewSessionModelChange: (modelName: string) => void
  models: ChatModel[]
  modelsLoading?: boolean
  desktopSidebarOpen: boolean
  mobileSidebarOpen?: boolean
  onToggleDesktopSidebar: () => void
  onOpenMobileSidebar: () => void
  hasSystemPrompt?: boolean
  onOpenSystemPrompt?: () => void
  onClearMessages?: () => void
  clearDisabled?: boolean
  clearing?: boolean
  showInspectorToggle?: boolean
  inspectorOpen?: boolean
  inspectorSourceCount?: number
  onToggleInspector?: () => void
  extraActions?: ReactNode
}

export function ConversationHeader({
  title,
  hasActiveSession,
  boundModelName,
  newSessionModel,
  onNewSessionModelChange,
  models,
  modelsLoading = false,
  desktopSidebarOpen,
  mobileSidebarOpen = false,
  onToggleDesktopSidebar,
  onOpenMobileSidebar,
  hasSystemPrompt = false,
  onOpenSystemPrompt,
  onClearMessages,
  clearDisabled = false,
  clearing = false,
  showInspectorToggle = false,
  inspectorOpen = false,
  inspectorSourceCount = 0,
  onToggleInspector,
  extraActions,
}: ConversationHeaderProps) {
  const mobileToggleLabel = mobileSidebarOpen ? '收起会话列表' : '展开会话列表'

  return (
    <header className="flex min-h-11 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line bg-surface px-3 py-1.5 sm:px-4">
      <div className="flex min-w-0 items-center gap-2">
        <Tooltip content={mobileToggleLabel}>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={mobileToggleLabel}
            className="lg:hidden shrink-0"
            onClick={onOpenMobileSidebar}
          >
            <PanelLeft className="h-4 w-4" aria-hidden="true" />
          </Button>
        </Tooltip>

        <Tooltip content={desktopSidebarOpen ? '收起会话列表' : '展开会话列表'}>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={desktopSidebarOpen ? '收起会话列表' : '展开会话列表'}
            className="hidden lg:inline-flex shrink-0"
            onClick={onToggleDesktopSidebar}
          >
            {desktopSidebarOpen ? (
              <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
            ) : (
              <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
            )}
          </Button>
        </Tooltip>

        <h1 className="max-w-[180px] truncate text-sm font-semibold tracking-tight text-ink sm:max-w-[260px]">
          {title}
        </h1>

        {hasActiveSession ? (
          <Badge variant="outline" className="shrink-0 font-mono text-[11px]">
            绑定模型：{boundModelName || '默认模型'}
          </Badge>
        ) : (
          <Select
            size="sm"
            aria-label="选择模型"
            disabled={modelsLoading}
            className="w-40 sm:w-44"
            value={newSessionModel}
            onChange={(e) => onNewSessionModelChange(e.target.value)}
          >
            <option value="">默认模型</option>
            {models.map((m) => (
              <option key={m.modelName} value={m.modelName}>
                {m.modelName}
              </option>
            ))}
          </Select>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {extraActions}

        {hasActiveSession && onOpenSystemPrompt ? (
          <Tooltip content="配置当前会话的系统提示词">
            <Button
              variant="outline"
              size="xs"
              aria-label="会话系统提示词"
              onClick={onOpenSystemPrompt}
            >
              <Settings2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">系统提示词</span>
              {hasSystemPrompt ? (
                <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-primary" />
              ) : null}
            </Button>
          </Tooltip>
        ) : null}

        {hasActiveSession && onClearMessages ? (
          <Tooltip content="清空当前会话消息">
            <span className="inline-flex">
              <Button
                variant="outline"
                size="xs"
                aria-label="清空当前会话消息"
                loading={clearing}
                disabled={clearDisabled}
                onClick={onClearMessages}
              >
                <Eraser className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">清空</span>
              </Button>
            </span>
          </Tooltip>
        ) : null}

        {showInspectorToggle && onToggleInspector ? (
          <Tooltip content={inspectorOpen ? '隐藏引用溯源面板' : '查看引用溯源面板'}>
            <Button
              variant="outline"
              size="xs"
              aria-label={inspectorOpen ? '隐藏引用溯源面板' : '查看引用溯源面板'}
              aria-pressed={inspectorOpen}
              className={cn(
                inspectorOpen && 'border-primary/30 bg-accent text-accent-fg hover:bg-accent',
              )}
              onClick={onToggleInspector}
            >
              <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">引用溯源</span>
              {inspectorSourceCount > 0 ? (
                <span className="rounded-[var(--radius-sm)] bg-surface-subtle px-1 py-0 text-[10px] font-medium tabular-nums text-ink-secondary">
                  {inspectorSourceCount}
                </span>
              ) : null}
            </Button>
          </Tooltip>
        ) : null}
      </div>
    </header>
  )
}

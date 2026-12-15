import { cn } from '@/lib/cn'
import { localizeRequestError } from '@/locales/zh-CN'
import { AlertCircle, RotateCw } from 'lucide-react'
import { Button } from './button'

export interface ErrorStateProps {
  title?: string
  message?: string | null
  onRetry?: () => void
  retryText?: string
  compact?: boolean
  className?: string
}

export function ErrorState({
  title = '数据加载失败',
  message,
  onRetry,
  retryText = '重试',
  compact = false,
  className,
}: ErrorStateProps) {
  const displayMessage = message ? localizeRequestError(message) : '请检查网络连接或稍后重试'
  return (
    <div
      role="alert"
      className={cn(
        'flex flex-col items-center justify-center rounded-[var(--radius-panel)] border border-danger/25 bg-danger-bg/40 text-center',
        compact ? 'gap-2 py-6 px-4' : 'gap-3 py-10 px-6',
        className,
      )}
    >
      <div className="flex h-9 w-9 items-center justify-center rounded-[var(--radius-control)] border border-danger/25 bg-surface text-danger">
        <AlertCircle className="h-4 w-4" aria-hidden="true" />
      </div>
      <div className="space-y-1 max-w-md">
        <p className="text-sm font-medium text-ink">{title}</p>
        <p className="text-xs leading-5 text-ink-secondary">{displayMessage}</p>
      </div>
      {onRetry ? (
        <Button variant="outline" size="sm" onClick={onRetry} className="mt-1">
          <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
          {retryText}
        </Button>
      ) : null}
    </div>
  )
}

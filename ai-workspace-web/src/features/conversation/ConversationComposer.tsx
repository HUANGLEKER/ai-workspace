import { Button, Tooltip } from '@/components/ui'
import { cn } from '@/lib/cn'
import { Send, Square } from 'lucide-react'
import { type ReactNode, type RefObject, useEffect, useRef } from 'react'

export interface ConversationComposerProps {
  value: string
  onChange: (value: string) => void
  onSend: () => void
  onStop: () => void
  streaming: boolean
  disabled?: boolean
  placeholder: string
  submitLabel: string
  helperText?: string
  footerLeft?: ReactNode
  textareaRef?: RefObject<HTMLTextAreaElement | null>
}

export function ConversationComposer({
  value,
  onChange,
  onSend,
  onStop,
  streaming,
  disabled = false,
  placeholder,
  submitLabel,
  helperText = 'Enter 发送 · Shift+Enter 换行',
  footerLeft,
  textareaRef,
}: ConversationComposerProps) {
  const internalRef = useRef<HTMLTextAreaElement>(null)
  const resolvedRef = textareaRef ?? internalRef

  useEffect(() => {
    const el = resolvedRef.current
    if (!el) return
    el.style.height = value ? 'auto' : '44px'
    const nextHeight = Math.min(Math.max(el.scrollHeight, 44), 180)
    el.style.height = `${nextHeight}px`
  }, [value, resolvedRef])

  const canSend = Boolean(value.trim()) && !disabled && !streaming

  return (
    <div className="shrink-0 border-t border-line bg-surface px-4 py-3 sm:px-6">
      <div
        className={cn(
          'mx-auto max-w-[760px] rounded-[var(--radius-panel)] border border-line bg-surface transition-colors duration-[var(--duration-fast)]',
          'hover:border-line-strong focus-within:border-[var(--c-focus-ring)] focus-within:ring-2 focus-within:ring-[var(--c-focus-ring)]/15',
          disabled && 'opacity-70',
        )}
      >
        <textarea
          ref={resolvedRef}
          rows={1}
          value={value}
          disabled={disabled}
          aria-label={placeholder}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              if (canSend) onSend()
            }
          }}
          className="block min-h-[44px] max-h-[180px] w-full resize-none bg-transparent px-3.5 pt-3 pb-1.5 text-sm leading-6 text-ink placeholder:text-ink-muted focus:outline-none disabled:cursor-not-allowed"
        />

        <div className="flex items-center justify-between gap-2 px-3 pb-2.5 pt-1">
          <div className="flex min-w-0 items-center gap-2 text-[11px] text-ink-muted">
            {footerLeft}
            <span className="truncate">{helperText}</span>
          </div>

          <div className="shrink-0">
            {streaming ? (
              <Tooltip content="停止当前生成">
                <Button variant="destructive" size="sm" aria-label="停止生成" onClick={onStop}>
                  <Square className="h-3.5 w-3.5" aria-hidden="true" />
                  停止
                </Button>
              </Tooltip>
            ) : (
              <Button variant="default" size="sm" disabled={!canSend} onClick={onSend}>
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                {submitLabel}
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

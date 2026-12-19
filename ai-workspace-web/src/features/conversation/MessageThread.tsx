import {
  ArrowDown,
  ArrowUpRight,
  BookOpen,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  FileText,
  RotateCcw,
  Trash2,
} from 'lucide-react'
import { type ReactNode, type RefObject, useEffect, useRef, useState } from 'react'
import { MarkdownView } from '@/components/MarkdownView'
import { Button, ErrorState, Skeleton, Tooltip } from '@/components/ui'
import { regenerationTarget } from '@/composables/conversationRun'
import { cn } from '@/lib/cn'
import type { MemoryReference, RagSource } from '@/types'
import { formatTokenCount } from '@/utils/format'
import type { ConversationMessage, StarterPrompt } from './types'

const NEAR_BOTTOM_THRESHOLD_PX = 96

export interface MessageThreadProps {
  messages: ConversationMessage[]
  loadingHistory: boolean
  historyError?: string | null
  onRetryHistory?: () => void
  streaming: boolean
  streamingPlaceholder?: string
  statusText?: string
  emptyIcon: ReactNode
  emptyTitle: string
  emptyDescription: string
  starterPrompts: StarterPrompt[]
  starterDisabled?: boolean
  onSelectStarter: (prompt: string) => void
  onRegenerate: (index: number) => void
  onDeleteMessage: (messageId: number) => void
  memories?: MemoryReference[]
  inspectedMessageIndex?: number | null
  inspectedSourceIndex?: number | null
  onInspectSource?: (messageIndex: number, sourceIndex?: number) => void
  endRef?: RefObject<HTMLDivElement | null>
}

function getMessageTokenInfo(msg: ConversationMessage): {
  text: string
  detail?: string
} | null {
  if (msg.usage !== undefined && msg.usage !== null) {
    return {
      text: formatTokenCount(msg.usage.totalTokens),
      detail: `输入 ${formatTokenCount(msg.usage.promptTokens)} · 输出 ${formatTokenCount(msg.usage.completionTokens)}`,
    }
  }
  if (msg.usage === null) {
    return { text: '未采集' }
  }
  if (msg.tokenCount !== undefined) {
    return {
      text: formatTokenCount(msg.tokenCount),
    }
  }
  return null
}

function formatSourceLocation(src: RagSource): string | null {
  if (src.page_no != null) return `第 ${src.page_no} 页`
  if (src.sheet_name) return `Sheet: ${src.sheet_name}`
  if (src.section_title) return src.section_title
  return null
}

function isScrolledNearBottom(el: HTMLElement): boolean {
  return el.scrollHeight - el.scrollTop - el.clientHeight <= NEAR_BOTTOM_THRESHOLD_PX
}

function CopyTextButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false)
  const timerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current)
    }
  }, [])

  function handleCopy() {
    if (!text) return
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(true)
      if (timerRef.current) window.clearTimeout(timerRef.current)
      timerRef.current = window.setTimeout(() => setCopied(false), 1500)
    })
  }

  return (
    <Tooltip content={copied ? '已复制' : label}>
      <button
        type="button"
        aria-label={copied ? '已复制' : label}
        onClick={handleCopy}
        className={cn(
          'inline-flex items-center gap-1 rounded-[var(--radius-sm)] px-1.5 py-0.5 text-[11px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--c-focus-ring)] cursor-pointer',
          copied ? 'text-success' : 'text-ink-muted hover:bg-surface-hover hover:text-ink',
        )}
      >
        {copied ? (
          <Check className="h-3 w-3" aria-hidden="true" />
        ) : (
          <Copy className="h-3 w-3" aria-hidden="true" />
        )}
        <span>{copied ? '已复制' : '复制'}</span>
      </button>
    </Tooltip>
  )
}

export function MessageThread({
  messages,
  loadingHistory,
  historyError = null,
  onRetryHistory,
  streaming,
  streamingPlaceholder = '思考中…',
  statusText = '',
  emptyIcon,
  emptyTitle,
  emptyDescription,
  starterPrompts,
  starterDisabled = false,
  onSelectStarter,
  onRegenerate,
  onDeleteMessage,
  memories = [],
  inspectedMessageIndex = null,
  inspectedSourceIndex = null,
  onInspectSource,
  endRef,
}: MessageThreadProps) {
  const [memoriesExpanded, setMemoriesExpanded] = useState(false)
  const [showScrollToBottom, setShowScrollToBottom] = useState(false)
  const scrollContainerRef = useRef<HTMLDivElement>(null)
  const isNearBottomRef = useRef(true)
  const prevStreamingRef = useRef(streaming)

  function scrollToBottom(behavior: ScrollBehavior = 'auto') {
    const el = scrollContainerRef.current
    if (!el) return
    isNearBottomRef.current = true
    setShowScrollToBottom(false)
    if (typeof el.scrollTo === 'function') {
      el.scrollTo({ top: el.scrollHeight, behavior })
    } else {
      el.scrollTop = el.scrollHeight
    }
  }

  function handleScroll() {
    const el = scrollContainerRef.current
    if (!el) return
    const nearBottom = isScrolledNearBottom(el)
    isNearBottomRef.current = nearBottom
    setShowScrollToBottom(!nearBottom && messages.length > 0)
  }

  // Re-pin cleanly when a brand-new streaming turn starts (false -> true)
  useEffect(() => {
    if (!prevStreamingRef.current && streaming) {
      isNearBottomRef.current = true
      setShowScrollToBottom(false)
    }
    prevStreamingRef.current = streaming
  }, [streaming])

  const lastMessage = messages[messages.length - 1]
  const lastContentLength = lastMessage?.content.length ?? 0
  const lastSourcesCount = lastMessage?.sources?.length ?? 0
  const scrollSignal = `${messages.length}:${lastContentLength}:${lastSourcesCount}:${statusText}`

  // Only auto-scroll when the user is pinned near the bottom; use instant 'auto' so streaming never stutters.
  // biome-ignore lint/correctness/useExhaustiveDependencies: scrollSignal intentionally tracks latest stream growth
  useEffect(() => {
    if (messages.length === 0) {
      isNearBottomRef.current = true
      setShowScrollToBottom(false)
      return
    }
    if (!isNearBottomRef.current) return
    const el = scrollContainerRef.current
    if (!el) return
    if (typeof el.scrollTo === 'function') {
      el.scrollTo({ top: el.scrollHeight, behavior: 'auto' })
    } else {
      el.scrollTop = el.scrollHeight
    }
  }, [scrollSignal, messages.length])

  return (
    <div className="relative flex min-h-0 flex-1 flex-col bg-canvas">
      <div
        ref={scrollContainerRef}
        onScroll={handleScroll}
        data-testid="message-thread-scroll"
        className="min-h-0 flex-1 overflow-y-auto px-4 pt-6 pb-8 sm:px-6"
      >
        <div className="mx-auto max-w-[740px] space-y-6">
          {loadingHistory ? (
            <div
              className="space-y-6 py-2"
              role="status"
              aria-busy="true"
              aria-label="正在加载历史消息"
            >
              <div className="flex justify-end">
                <Skeleton className="h-10 w-56 rounded-[var(--radius-panel)]" />
              </div>
              <div className="space-y-2.5">
                <Skeleton className="h-4 w-3/4" />
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-5/6" />
                <Skeleton className="h-4 w-2/3" />
              </div>
              <div className="flex justify-end">
                <Skeleton className="h-10 w-44 rounded-[var(--radius-panel)]" />
              </div>
              <div className="space-y-2.5">
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-4/5" />
              </div>
            </div>
          ) : historyError ? (
            <div className="py-8">
              <ErrorState
                title="历史消息加载失败"
                message={historyError}
                onRetry={onRetryHistory}
              />
            </div>
          ) : messages.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 sm:py-16 text-center">
              <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-[var(--radius-panel)] border border-line bg-surface text-ink-secondary">
                {emptyIcon}
              </div>
              <h2 className="text-base font-semibold tracking-tight text-ink">{emptyTitle}</h2>
              <p className="mt-1.5 max-w-[460px] text-balance text-xs leading-5 text-ink-muted">
                {emptyDescription}
              </p>

              {starterPrompts.length > 0 ? (
                <div className="mt-7 grid w-full max-w-[640px] grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {starterPrompts.map((item) => (
                    <button
                      key={item.title}
                      type="button"
                      disabled={starterDisabled}
                      onClick={() => onSelectStarter(item.prompt)}
                      className="group flex flex-col items-start gap-1 rounded-[var(--radius-panel)] border border-line bg-surface p-3 text-left transition-colors duration-[var(--duration-fast)] hover:border-line-strong hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--c-focus-ring)] disabled:pointer-events-none disabled:opacity-45 cursor-pointer"
                    >
                      <div className="flex w-full items-center justify-between gap-2">
                        <span className="text-xs font-medium text-ink">{item.title}</span>
                        <ArrowUpRight
                          className="h-3.5 w-3.5 shrink-0 text-ink-muted transition-transform duration-[var(--duration-fast)] group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-ink"
                          aria-hidden="true"
                        />
                      </div>
                      <span className="line-clamp-2 text-[11px] leading-4 text-ink-muted">
                        {item.description}
                      </span>
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          ) : (
            messages.map((msg, idx) => {
              const isLast = idx === messages.length - 1
              const isStreamingThis = streaming && isLast && msg.role === 'assistant'
              const regenTarget =
                msg.role === 'assistant' ? regenerationTarget(messages, idx) : undefined
              const tokenInfo = msg.role === 'assistant' ? getMessageTokenInfo(msg) : null
              const sources = msg.role === 'assistant' && msg.sources ? msg.sources : []

              if (msg.role === 'user') {
                return (
                  <div
                    key={msg.id ?? `user-${idx}`}
                    className="group flex flex-col items-end gap-1.5"
                  >
                    <div className="max-w-[78%] rounded-[var(--radius-control)] border border-line bg-surface-subtle px-3.5 py-2.5 text-sm leading-6 text-ink whitespace-pre-wrap break-words">
                      {msg.content}
                    </div>
                    <div className="flex items-center gap-1 px-0.5 opacity-0 transition-opacity duration-[var(--duration-fast)] group-hover:opacity-100 group-focus-within:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100">
                      <CopyTextButton text={msg.content} label="复制提问内容" />
                      {msg.id && !streaming ? (
                        <Tooltip content="删除此消息">
                          <button
                            type="button"
                            aria-label="删除此消息"
                            onClick={() => onDeleteMessage(msg.id!)}
                            className="inline-flex items-center gap-1 rounded-[var(--radius-sm)] px-1.5 py-0.5 text-[11px] text-ink-muted transition-colors hover:bg-danger-bg hover:text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--c-focus-ring)] cursor-pointer"
                          >
                            <Trash2 className="h-3 w-3" aria-hidden="true" />
                            <span>删除</span>
                          </button>
                        </Tooltip>
                      ) : null}
                    </div>
                  </div>
                )
              }

              return (
                <article
                  key={msg.id ?? `assistant-${idx}`}
                  className="group flex w-full flex-col items-start gap-2.5"
                >
                  <div className="w-full min-w-0 text-ink">
                    <MarkdownView
                      content={msg.content || (isStreamingThis ? streamingPlaceholder : '')}
                      caret={isStreamingThis ? 'blink' : 'none'}
                    />
                  </div>

                  {sources.length > 0 && onInspectSource ? (
                    <div className="flex w-full flex-wrap items-center gap-1.5 pt-0.5">
                      {sources.map((src, sIdx) => {
                        const loc = formatSourceLocation(src)
                        const displayName = src.file_name || `来源 ${sIdx + 1}`
                        const isSelected =
                          inspectedMessageIndex === idx && inspectedSourceIndex === sIdx
                        return (
                          <button
                            key={src.chunk_id ?? `${src.document_id}-${sIdx}`}
                            type="button"
                            title={[displayName, loc].filter(Boolean).join(' · ')}
                            onClick={() => onInspectSource(idx, sIdx)}
                            className={cn(
                              'inline-flex max-w-full sm:max-w-[380px] items-center gap-1.5 rounded-[var(--radius-sm)] border px-2 py-1 text-[11px] transition-colors duration-[var(--duration-fast)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--c-focus-ring)] cursor-pointer',
                              isSelected
                                ? 'border-primary/40 bg-accent text-accent-fg'
                                : 'border-line bg-surface text-ink-secondary hover:border-line-strong hover:bg-surface-hover hover:text-ink',
                            )}
                          >
                            <FileText
                              className="h-3 w-3 shrink-0 text-ink-muted"
                              aria-hidden="true"
                            />
                            <span className="shrink-0 font-mono text-[10px] font-semibold tabular-nums text-primary-text">
                              [{sIdx + 1}]
                            </span>
                            <span className="min-w-[64px] max-w-[180px] shrink-0 truncate font-medium">
                              {displayName}
                            </span>
                            {loc ? (
                              <span className="min-w-0 max-w-[140px] truncate text-ink-muted">
                                · {loc}
                              </span>
                            ) : null}
                            {src.cited ? (
                              <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-success">
                                <span
                                  aria-hidden="true"
                                  className="h-1.5 w-1.5 rounded-full bg-success"
                                />
                                已引用
                              </span>
                            ) : null}
                          </button>
                        )
                      })}

                      <Button
                        variant="ghost"
                        size="xs"
                        className="h-6 px-2 text-[11px] text-ink-muted"
                        onClick={() => onInspectSource(idx, 0)}
                      >
                        <BookOpen className="h-3 w-3" aria-hidden="true" />
                        <span>查看全部来源</span>
                        <span className="tabular-nums">({sources.length})</span>
                      </Button>
                    </div>
                  ) : null}

                  <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[11px] text-ink-muted">
                    {tokenInfo !== null ? (
                      tokenInfo.detail ? (
                        <Tooltip content={tokenInfo.detail}>
                          <span
                            // biome-ignore lint/a11y/noNoninteractiveTabindex: Keyboard-focusable telemetry span for token usage tooltip without misusing button semantics
                            tabIndex={0}
                            className="inline-flex items-center rounded-[var(--radius-sm)] border border-line bg-surface px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-ink-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--c-focus-ring)] cursor-help"
                          >
                            Tokens: {tokenInfo.text}
                          </span>
                        </Tooltip>
                      ) : (
                        <span className="inline-flex items-center rounded-[var(--radius-sm)] border border-line bg-surface px-1.5 py-0.5 font-mono text-[11px] tabular-nums text-ink-muted">
                          Tokens: {tokenInfo.text}
                        </span>
                      )
                    ) : null}

                    <div className="flex items-center gap-1 opacity-75 transition-opacity duration-[var(--duration-fast)] group-hover:opacity-100 group-focus-within:opacity-100 focus-within:opacity-100">
                      {msg.content && !isStreamingThis ? (
                        <CopyTextButton text={msg.content} label="复制回答内容" />
                      ) : null}

                      {!streaming && msg.id ? (
                        regenTarget ? (
                          <Tooltip content="重新生成此回答">
                            <button
                              type="button"
                              aria-label="重新生成此回答"
                              onClick={() => onRegenerate(idx)}
                              className="inline-flex items-center gap-1 rounded-[var(--radius-sm)] px-1.5 py-0.5 text-[11px] text-ink-muted transition-colors hover:bg-surface-hover hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--c-focus-ring)] cursor-pointer"
                            >
                              <RotateCcw className="h-3 w-3" aria-hidden="true" />
                              <span>重新生成</span>
                            </button>
                          </Tooltip>
                        ) : (
                          <Tooltip content="缺少关联原问题，无法重新生成">
                            <span className="inline-flex">
                              <button
                                type="button"
                                disabled
                                aria-label="缺少关联原问题，无法重新生成"
                                className="inline-flex items-center gap-1 rounded-[var(--radius-sm)] px-1.5 py-0.5 text-[11px] text-ink-muted opacity-45 cursor-not-allowed"
                              >
                                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                                <span>重新生成</span>
                              </button>
                            </span>
                          </Tooltip>
                        )
                      ) : null}

                      {msg.id && !streaming ? (
                        <Tooltip content="删除此消息">
                          <button
                            type="button"
                            aria-label="删除此消息"
                            onClick={() => onDeleteMessage(msg.id!)}
                            className="inline-flex items-center gap-1 rounded-[var(--radius-sm)] px-1.5 py-0.5 text-[11px] text-ink-muted transition-colors hover:bg-danger-bg hover:text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--c-focus-ring)] cursor-pointer"
                          >
                            <Trash2 className="h-3 w-3" aria-hidden="true" />
                            <span>删除</span>
                          </button>
                        </Tooltip>
                      ) : null}
                    </div>
                  </div>
                </article>
              )
            })
          )}

          {statusText ? (
            <output className="inline-flex items-center gap-2 rounded-[var(--radius-sm)] border border-line bg-surface px-2.5 py-1 text-xs text-ink-secondary">
              <span aria-hidden="true" className="h-1.5 w-1.5 animate-pulse rounded-full bg-info" />
              <span>{statusText}</span>
            </output>
          ) : null}

          {memories.length > 0 ? (
            <div className="border-t border-line pt-3">
              <button
                type="button"
                aria-expanded={memoriesExpanded}
                onClick={() => setMemoriesExpanded((v) => !v)}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-secondary transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--c-focus-ring)] rounded-[var(--radius-sm)] cursor-pointer"
              >
                {memoriesExpanded ? (
                  <ChevronDown className="h-3.5 w-3.5 text-ink-muted" aria-hidden="true" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5 text-ink-muted" aria-hidden="true" />
                )}
                <Brain className="h-3.5 w-3.5 text-primary-text" aria-hidden="true" />
                <span>召回记忆</span>
                <span className="tabular-nums text-ink-muted">({memories.length})</span>
              </button>

              {memoriesExpanded ? (
                <ul className="mt-2 divide-y divide-line border-t border-line">
                  {memories.map((mem, idx) => (
                    <li
                      key={mem.memoryId ?? mem.memory_id ?? `mem-${idx}`}
                      className="py-2 text-xs leading-5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-ink">{mem.title || '记忆片段'}</span>
                        {mem.score != null ? (
                          <span className="font-mono text-[11px] tabular-nums text-ink-muted">
                            相关度 {mem.score.toFixed(2)}
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-0.5 text-ink-secondary">{mem.content}</p>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}

          <div ref={endRef} />
        </div>
      </div>

      {showScrollToBottom ? (
        <div className="pointer-events-none absolute inset-x-0 bottom-3 z-10 flex justify-center">
          <Button
            variant="outline"
            size="xs"
            aria-label="回到底部"
            onClick={() => scrollToBottom('smooth')}
            className="pointer-events-auto h-7 rounded-full border-line-strong bg-surface-raised px-3 text-xs font-medium text-ink shadow-[var(--shadow-popover)] hover:bg-surface-hover"
          >
            <ArrowDown className="h-3.5 w-3.5 text-ink-secondary" aria-hidden="true" />
            <span>回到底部</span>
          </Button>
        </div>
      ) : null}
    </div>
  )
}

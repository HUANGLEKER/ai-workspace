import {
  createSession,
  deleteChatMessage,
  deleteSession,
  listMessages,
  listModels,
  listSessions,
  renameSession,
  sendMessageStream,
  updateSessionPreferences,
  updateSessionPrompt,
} from '@/api/chat'
import { MarkdownView } from '@/components/MarkdownView'
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Select,
  Textarea,
  toast,
} from '@/components/ui'
import {
  bindTurnIds,
  createConversationRun,
  mergeUsage,
  regenerationTarget,
} from '@/composables/conversationRun'
import { cn } from '@/lib/cn'
import type { ChatMessage, ChatSession, MemoryReference, TokenUsage } from '@/types'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Brain,
  Globe,
  MessageSquarePlus,
  Pencil,
  Pin,
  RotateCcw,
  Send,
  Settings2,
  Square,
  Star,
  Trash2,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'

type UiChatMessage = ChatMessage & { usage?: TokenUsage | null }

export function ChatPage() {
  const qc = useQueryClient()
  const [activeSessionId, setActiveSessionId] = useState<number | undefined>()
  const [newSessionModel, setNewSessionModel] = useState('')
  const [messages, setMessages] = useState<UiChatMessage[]>([])
  const [loadingHistory, setLoadingHistory] = useState(false)
  const [input, setInput] = useState('')
  const [streaming, setStreaming] = useState(false)
  const [statusText, setStatusText] = useState('')
  const [webSearch, setWebSearch] = useState(false)
  const [useMemory, setUseMemory] = useState(false)
  const [lastMemories, setLastMemories] = useState<MemoryReference[]>([])
  const [promptDialogOpen, setPromptDialogOpen] = useState(false)
  const [promptDraft, setPromptDraft] = useState('')

  const activeSessionRef = useRef<number | undefined>(activeSessionId)
  activeSessionRef.current = activeSessionId
  const historyReqRef = useRef(0)
  const runRef = useRef<ReturnType<typeof createConversationRun> | null>(null)
  const endRef = useRef<HTMLDivElement>(null)

  if (!runRef.current) {
    runRef.current = createConversationRun(() => activeSessionRef.current)
  }

  useEffect(() => {
    return () => {
      runRef.current?.dispose()
    }
  }, [])

  const modelsQuery = useQuery({ queryKey: ['chat', 'models'], queryFn: listModels })
  const sessionsQuery = useQuery({ queryKey: ['chat', 'sessions'], queryFn: listSessions })

  const sortedSessions = useMemo(() => {
    const list = [...(sessionsQuery.data ?? [])]
    return list.sort((a, b) => Number(b.pinned) - Number(a.pinned))
  }, [sessionsQuery.data])

  const activeSession: ChatSession | undefined = sortedSessions.find(
    (s) => s.id === activeSessionId,
  )

  async function selectSession(id: number) {
    if (id === activeSessionId) return
    runRef.current?.invalidate()
    setStreaming(false)
    setStatusText('')
    setLastMemories([])
    setActiveSessionId(id)
    setMessages([])
    const reqId = ++historyReqRef.current
    setLoadingHistory(true)
    try {
      const list = await listMessages(id)
      if (reqId === historyReqRef.current && activeSessionRef.current === id) {
        setMessages(list)
      }
    } catch (err) {
      if (reqId === historyReqRef.current) {
        toast.error(err instanceof Error ? err.message : '加载历史消息失败')
      }
    } finally {
      if (reqId === historyReqRef.current) setLoadingHistory(false)
    }
  }

  const createSessionMutation = useMutation({
    mutationFn: () => createSession({ title: '新对话', modelName: newSessionModel || undefined }),
    onSuccess: (created) => {
      void qc.invalidateQueries({ queryKey: ['chat', 'sessions'] })
      runRef.current?.invalidate()
      setStreaming(false)
      setActiveSessionId(created.id)
      setMessages([])
      setLastMemories([])
    },
  })

  const deleteSessionMutation = useMutation({
    mutationFn: deleteSession,
    onSuccess: (_, deletedId) => {
      if (activeSessionRef.current === deletedId) {
        runRef.current?.invalidate()
        setStreaming(false)
        setActiveSessionId(undefined)
        setMessages([])
      }
      void qc.invalidateQueries({ queryKey: ['chat', 'sessions'] })
    },
  })

  const renameMutation = useMutation({
    mutationFn: ({ id, title }: { id: number; title: string }) => renameSession(id, title),
    onSuccess: () => {
      toast.success('会话名称已更新')
      void qc.invalidateQueries({ queryKey: ['chat', 'sessions'] })
    },
  })

  const prefMutation = useMutation({
    mutationFn: ({ id, pinned, favorite }: { id: number; pinned: boolean; favorite: boolean }) =>
      updateSessionPreferences(id, { pinned, favorite }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['chat', 'sessions'] }),
  })

  const promptMutation = useMutation({
    mutationFn: () => updateSessionPrompt(activeSessionId!, promptDraft),
    onSuccess: () => {
      setPromptDialogOpen(false)
      toast.success('会话系统提示词已保存')
      void qc.invalidateQueries({ queryKey: ['chat', 'sessions'] })
    },
  })

  async function runTurn(
    sessionId: number,
    content: string,
    opts?: { regenerateMessageId?: number; userMsgOverride?: UiChatMessage },
  ) {
    const turn = runRef.current!.start(sessionId)
    setStreaming(true)
    setStatusText('')

    const userMsg: UiChatMessage = opts?.userMsgOverride ?? {
      role: 'user',
      content,
    }
    const assistantMsg: UiChatMessage = {
      role: 'assistant',
      content: '',
      usage: null,
    }

    setMessages((prev) =>
      opts?.userMsgOverride ? [...prev, assistantMsg] : [...prev, userMsg, assistantMsg],
    )

    let accUsage: TokenUsage | null = null

    await sendMessageStream(
      sessionId,
      content,
      (chunk) => {
        if (!turn.active()) return
        setMessages((prev) => {
          const next = [...prev]
          const last = next[next.length - 1]
          if (last && last.role === 'assistant') {
            next[next.length - 1] = { ...last, content: last.content + chunk }
          }
          return next
        })
        endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
      },
      () => {
        if (!turn.active()) return
        setStreaming(false)
        setStatusText('')
      },
      (err) => {
        if (!turn.active()) return
        setStreaming(false)
        setStatusText('')
        toast.error(err)
      },
      turn.signal,
      (usage) => {
        if (!turn.active()) return
        accUsage = mergeUsage(accUsage, usage)
        const snapshot = accUsage
        setMessages((prev) => {
          const next = [...prev]
          const last = next[next.length - 1]
          if (last && last.role === 'assistant') {
            next[next.length - 1] = { ...last, usage: snapshot }
          }
          return next
        })
      },
      () => {
        if (!turn.active()) return
        void qc.invalidateQueries({ queryKey: ['chat', 'sessions'] })
      },
      {
        isActive: turn.active,
        regenerateMessageId: opts?.regenerateMessageId,
        webSearch,
        useMemory,
        onStatus: (s) => {
          if (turn.active()) setStatusText(s)
        },
        onMemory: (mems) => {
          if (turn.active()) setLastMemories(mems)
        },
        onMessageIds: (ids) => {
          if (!turn.active()) return
          setMessages((prev) => {
            const draft = [...prev]
            const bound = bindTurnIds(draft, userMsg, ids)
            if (!bound) return prev
            const last = prev[prev.length - 1]
            const updatedAssistant: UiChatMessage = {
              ...(last?.role === 'assistant' ? last : assistantMsg),
              id: bound.id,
              replyToMessageId: bound.replyToMessageId,
            }
            return [...draft, updatedAssistant]
          })
        },
      },
    )
  }

  async function handleSend() {
    const text = input.trim()
    if (!text || streaming || loadingHistory) return
    setInput('')
    let sid = activeSessionId
    if (!sid) {
      try {
        const created = await createSession({
          title: text.slice(0, 24),
          modelName: newSessionModel || undefined,
        })
        sid = created.id
        activeSessionRef.current = sid
        setActiveSessionId(sid)
        void qc.invalidateQueries({ queryKey: ['chat', 'sessions'] })
      } catch (err) {
        toast.error(err instanceof Error ? err.message : '创建会话失败')
        return
      }
    }
    await runTurn(sid, text)
  }

  async function handleRegenerate(index: number) {
    if (!activeSessionId || streaming || loadingHistory) return
    const target = regenerationTarget(messages, index)
    if (!target) return
    await runTurn(activeSessionId, target.user.content, {
      regenerateMessageId: target.assistantId,
      userMsgOverride: target.user,
    })
  }

  async function handleDeleteMessage(messageId: number) {
    if (!activeSessionId || streaming) return
    try {
      await deleteChatMessage(activeSessionId, messageId)
      setMessages((prev) => prev.filter((m) => m.id !== messageId))
      toast.success('消息已删除')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '删除失败')
    }
  }

  return (
    <div className="flex h-full min-h-0">
      <aside className="flex w-68 shrink-0 flex-col border-r border-line bg-surface">
        <div className="border-b border-line p-3">
          <Button
            className="w-full"
            disabled={createSessionMutation.isPending}
            onClick={() => createSessionMutation.mutate()}
          >
            <MessageSquarePlus className="h-4 w-4" />
            新建对话
          </Button>
        </div>
        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          {sortedSessions.map((s) => (
            <div
              key={s.id}
              className={cn(
                'group flex items-center justify-between gap-1 rounded-lg px-2.5 py-2 text-sm transition-colors',
                s.id === activeSessionId
                  ? 'bg-accent text-accent-fg font-medium'
                  : 'text-ink-muted hover:bg-surface-sunken hover:text-ink',
              )}
            >
              <button
                type="button"
                className="flex min-w-0 flex-1 items-center gap-1.5 truncate text-left cursor-pointer"
                onClick={() => void selectSession(s.id)}
              >
                {s.pinned ? <Pin className="h-3 w-3 shrink-0 text-primary" /> : null}
                {s.favorite ? (
                  <Star className="h-3 w-3 shrink-0 text-warning fill-warning" />
                ) : null}
                <span className="truncate">{s.title || '未命名对话'}</span>
              </button>
              <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
                <button
                  type="button"
                  aria-label={s.pinned ? '取消置顶' : '置顶会话'}
                  className="p-0.5 hover:text-ink cursor-pointer"
                  onClick={() =>
                    prefMutation.mutate({ id: s.id, pinned: !s.pinned, favorite: s.favorite })
                  }
                >
                  <Pin className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  aria-label={s.favorite ? '取消收藏' : '收藏会话'}
                  className="p-0.5 hover:text-warning cursor-pointer"
                  onClick={() =>
                    prefMutation.mutate({ id: s.id, pinned: s.pinned, favorite: !s.favorite })
                  }
                >
                  <Star className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  aria-label="重命名会话"
                  className="p-0.5 hover:text-ink cursor-pointer"
                  onClick={() => {
                    const next = window.prompt('输入新会话名称', s.title)
                    if (next?.trim()) renameMutation.mutate({ id: s.id, title: next.trim() })
                  }}
                >
                  <Pencil className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  aria-label="删除会话"
                  className="p-0.5 hover:text-danger cursor-pointer"
                  onClick={() => {
                    if (window.confirm(`确认删除会话「${s.title}」？`)) {
                      deleteSessionMutation.mutate(s.id)
                    }
                  }}
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            </div>
          ))}
        </div>
      </aside>

      <section className="flex min-w-0 flex-1 flex-col bg-canvas">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-surface px-4 py-2.5">
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium text-ink">{activeSession?.title || '新对话'}</span>
            {activeSession?.modelName ? (
              <Badge variant="outline">绑定模型：{activeSession.modelName}</Badge>
            ) : (
              <Select
                aria-label="选择模型"
                className="h-8 w-48 text-xs"
                value={newSessionModel}
                onChange={(e) => setNewSessionModel(e.target.value)}
              >
                <option value="">默认模型</option>
                {(modelsQuery.data ?? []).map((m) => (
                  <option key={m.modelName} value={m.modelName}>
                    {m.modelName}
                  </option>
                ))}
              </Select>
            )}
          </div>
          <div className="flex items-center gap-2">
            {activeSession ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setPromptDraft(activeSession.systemPrompt ?? '')
                  setPromptDialogOpen(true)
                }}
              >
                <Settings2 className="h-3.5 w-3.5" />
                系统提示词
              </Button>
            ) : null}
            <Button
              variant={webSearch ? 'default' : 'outline'}
              size="sm"
              onClick={() => setWebSearch((v) => !v)}
            >
              <Globe className="h-3.5 w-3.5" />
              联网搜索
            </Button>
            <Button
              variant={useMemory ? 'default' : 'outline'}
              size="sm"
              onClick={() => setUseMemory((v) => !v)}
            >
              <Brain className="h-3.5 w-3.5" />
              记忆增强
            </Button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-6">
          <div className="mx-auto max-w-3xl space-y-5">
            {loadingHistory ? (
              <div className="py-12 text-center text-sm text-ink-muted">正在加载历史消息…</div>
            ) : messages.length === 0 ? (
              <div className="py-16 text-center text-sm text-ink-muted">
                输入问题开始对话，支持流式输出、Mermaid 图表、联网检索与长期记忆增强
              </div>
            ) : (
              messages.map((msg, idx) => {
                const isLast = idx === messages.length - 1
                const canRegen = msg.role === 'assistant' && !!regenerationTarget(messages, idx)
                const tokenText =
                  msg.usage?.totalTokens !== undefined
                    ? msg.usage.totalTokens === null
                      ? '未采集'
                      : String(msg.usage.totalTokens)
                    : msg.tokenCount !== undefined
                      ? msg.tokenCount === null
                        ? '未采集'
                        : String(msg.tokenCount)
                      : null

                return (
                  <div
                    key={msg.id ?? `${msg.role}-${idx}`}
                    className={cn(
                      'flex flex-col gap-1.5',
                      msg.role === 'user' ? 'items-end' : 'items-start',
                    )}
                  >
                    <div
                      className={cn(
                        'max-w-[85%] rounded-2xl px-4 py-3',
                        msg.role === 'user'
                          ? 'bg-primary text-primary-fg text-sm whitespace-pre-wrap'
                          : 'border border-line bg-surface text-ink shadow-[var(--shadow-panel)]',
                      )}
                    >
                      {msg.role === 'assistant' ? (
                        <MarkdownView
                          content={msg.content || (streaming && isLast ? '思考中…' : '')}
                          caret={streaming && isLast ? 'blink' : 'none'}
                        />
                      ) : (
                        msg.content
                      )}
                    </div>

                    <div className="flex items-center gap-2 px-1 text-[11px] text-ink-muted">
                      {msg.role === 'assistant' && tokenText !== null ? (
                        <span>Tokens: {tokenText}</span>
                      ) : null}
                      {canRegen && !streaming ? (
                        <button
                          type="button"
                          onClick={() => void handleRegenerate(idx)}
                          className="inline-flex items-center gap-1 hover:text-ink cursor-pointer"
                        >
                          <RotateCcw className="h-3 w-3" />
                          重新生成
                        </button>
                      ) : null}
                      {msg.id && !streaming ? (
                        <button
                          type="button"
                          onClick={() => void handleDeleteMessage(msg.id!)}
                          className="inline-flex items-center gap-1 hover:text-danger cursor-pointer"
                        >
                          <Trash2 className="h-3 w-3" />
                          删除
                        </button>
                      ) : null}
                    </div>
                  </div>
                )
              })
            )}

            {statusText ? (
              <div className="text-xs text-ink-muted animate-pulse">{statusText}</div>
            ) : null}

            {lastMemories.length > 0 ? (
              <div className="rounded-xl border border-line bg-surface p-3 text-xs">
                <div className="mb-1.5 font-medium text-ink">召回记忆 ({lastMemories.length})</div>
                <ul className="space-y-1 text-ink-muted">
                  {lastMemories.map((m, i) => (
                    <li key={m.memoryId ?? m.memory_id ?? `mem-${i}`}>· {m.title || m.content}</li>
                  ))}
                </ul>
              </div>
            ) : null}

            <div ref={endRef} />
          </div>
        </div>

        <div className="border-t border-line bg-surface p-4">
          <div className="mx-auto flex max-w-3xl items-end gap-2">
            <Textarea
              rows={2}
              value={input}
              disabled={loadingHistory}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  void handleSend()
                }
              }}
              placeholder="输入消息，Enter 发送，Shift+Enter 换行…"
              className="min-h-[44px] flex-1 resize-none"
            />
            {streaming ? (
              <Button variant="destructive" onClick={() => runRef.current?.stop()}>
                <Square className="h-4 w-4" />
                停止
              </Button>
            ) : (
              <Button disabled={!input.trim() || loadingHistory} onClick={() => void handleSend()}>
                <Send className="h-4 w-4" />
                发送
              </Button>
            )}
          </div>
        </div>
      </section>

      <Dialog open={promptDialogOpen} onOpenChange={setPromptDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>会话系统提示词</DialogTitle>
          </DialogHeader>
          <Textarea
            rows={6}
            value={promptDraft}
            onChange={(e) => setPromptDraft(e.target.value)}
            placeholder="为当前会话设定角色或输出规范（留空则使用默认行为）…"
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setPromptDialogOpen(false)}>
              取消
            </Button>
            <Button disabled={promptMutation.isPending} onClick={() => promptMutation.mutate()}>
              保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

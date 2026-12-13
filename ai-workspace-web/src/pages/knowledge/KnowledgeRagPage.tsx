import { listModels } from '@/api/chat'
import {
  clearRagMessages,
  createRagSession,
  deleteRagMessage,
  deleteRagSession,
  listKnowledgeBases,
  listRagMessages,
  listRagSessions,
  ragChatStream,
  renameRagSession,
  updateRagSessionPreferences,
  updateRagSessionPrompt,
} from '@/api/kb'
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
import type { ChatMessage, RagSession, RagSource, TokenUsage } from '@/types'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Eraser,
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

type UiRagMessage = ChatMessage & { usage?: TokenUsage | null }

export function KnowledgeRagPage() {
  const qc = useQueryClient()
  const [selectedKbId, setSelectedKbId] = useState<number | undefined>()
  const [activeSessionId, setActiveSessionId] = useState<number | undefined>()
  const [newSessionModel, setNewSessionModel] = useState('')
  const [messages, setMessages] = useState<UiRagMessage[]>([])
  const [loadingHistory, setLoadingHistory] = useState(false)
  const [input, setInput] = useState('')
  const [streaming, setStreaming] = useState(false)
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

  useEffect(() => () => runRef.current?.dispose(), [])

  const kbQuery = useQuery({ queryKey: ['kb', 'list'], queryFn: listKnowledgeBases })
  const modelsQuery = useQuery({ queryKey: ['chat', 'models'], queryFn: listModels })
  const effectiveKbId = selectedKbId ?? kbQuery.data?.[0]?.id

  const sessionsQuery = useQuery({
    queryKey: ['rag', 'sessions', effectiveKbId],
    queryFn: () => listRagSessions(effectiveKbId),
    enabled: !!effectiveKbId,
  })

  const sortedSessions = useMemo(() => {
    const list = [...(sessionsQuery.data ?? [])]
    return list.sort((a, b) => Number(b.pinned) - Number(a.pinned))
  }, [sessionsQuery.data])

  const activeSession: RagSession | undefined = sortedSessions.find((s) => s.id === activeSessionId)

  function handleKbChange(nextKbId: number) {
    runRef.current?.invalidate()
    setStreaming(false)
    setSelectedKbId(nextKbId)
    setActiveSessionId(undefined)
    setMessages([])
  }

  async function selectSession(session: RagSession) {
    if (session.kbId !== effectiveKbId) return
    if (session.id === activeSessionId) return
    runRef.current?.invalidate()
    setStreaming(false)
    setActiveSessionId(session.id)
    setMessages([])
    const reqId = ++historyReqRef.current
    setLoadingHistory(true)
    try {
      const list = await listRagMessages(session.id)
      if (reqId === historyReqRef.current && activeSessionRef.current === session.id) {
        setMessages(list)
      }
    } catch (err) {
      if (reqId === historyReqRef.current) {
        toast.error(err instanceof Error ? err.message : '加载问答历史失败')
      }
    } finally {
      if (reqId === historyReqRef.current) setLoadingHistory(false)
    }
  }

  const createSessionMutation = useMutation({
    mutationFn: () =>
      createRagSession({
        kbId: effectiveKbId!,
        title: '知识库新对话',
        modelName: newSessionModel || undefined,
      }),
    onSuccess: (created) => {
      void qc.invalidateQueries({ queryKey: ['rag', 'sessions', effectiveKbId] })
      runRef.current?.invalidate()
      setStreaming(false)
      setActiveSessionId(created.id)
      setMessages([])
    },
  })

  const deleteSessionMutation = useMutation({
    mutationFn: deleteRagSession,
    onSuccess: (_, deletedId) => {
      if (activeSessionRef.current === deletedId) {
        runRef.current?.invalidate()
        setStreaming(false)
        setActiveSessionId(undefined)
        setMessages([])
      }
      void qc.invalidateQueries({ queryKey: ['rag', 'sessions', effectiveKbId] })
    },
  })

  const renameMutation = useMutation({
    mutationFn: ({ id, title }: { id: number; title: string }) => renameRagSession(id, title),
    onSuccess: () => {
      toast.success('会话名称已更新')
      void qc.invalidateQueries({ queryKey: ['rag', 'sessions', effectiveKbId] })
    },
  })

  const prefMutation = useMutation({
    mutationFn: ({ id, pinned, favorite }: { id: number; pinned: boolean; favorite: boolean }) =>
      updateRagSessionPreferences(id, { pinned, favorite }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['rag', 'sessions', effectiveKbId] }),
  })

  const promptMutation = useMutation({
    mutationFn: () => updateRagSessionPrompt(activeSessionId!, promptDraft),
    onSuccess: () => {
      setPromptDialogOpen(false)
      toast.success('问答系统提示词已保存')
      void qc.invalidateQueries({ queryKey: ['rag', 'sessions', effectiveKbId] })
    },
  })

  const clearMutation = useMutation({
    mutationFn: () => clearRagMessages(activeSessionId!),
    onSuccess: () => {
      setMessages([])
      toast.success('已清空当前问答记录')
    },
  })

  async function runTurn(
    sessionId: number,
    question: string,
    opts?: { regenerateMessageId?: number; userMsgOverride?: UiRagMessage },
  ) {
    const turn = runRef.current!.start(sessionId)
    setStreaming(true)
    const userMsg: UiRagMessage = opts?.userMsgOverride ?? { role: 'user', content: question }
    const assistantMsg: UiRagMessage = { role: 'assistant', content: '', sources: [], usage: null }
    setMessages((prev) =>
      opts?.userMsgOverride ? [...prev, assistantMsg] : [...prev, userMsg, assistantMsg],
    )

    let accUsage: TokenUsage | null = null
    let pendingSources: RagSource[] = []

    await ragChatStream(
      {
        sessionId,
        question,
        regenerateMessageId: opts?.regenerateMessageId,
        model: activeSession?.modelName || newSessionModel || undefined,
      },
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
      (sources) => {
        if (!turn.active()) return
        pendingSources = sources
        setMessages((prev) => {
          const next = [...prev]
          const last = next[next.length - 1]
          if (last && last.role === 'assistant') {
            next[next.length - 1] = { ...last, sources }
          }
          return next
        })
      },
      () => {
        if (!turn.active()) return
        setStreaming(false)
      },
      (err) => {
        if (!turn.active()) return
        setStreaming(false)
        toast.error(err)
      },
      turn.signal,
      {
        isActive: turn.active,
        onUsage: (usage) => {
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
        onTitle: () => {
          if (turn.active()) {
            void qc.invalidateQueries({ queryKey: ['rag', 'sessions', effectiveKbId] })
          }
        },
        onMessageIds: (ids) => {
          if (!turn.active()) return
          setMessages((prev) => {
            const draft = [...prev]
            const bound = bindTurnIds(draft, userMsg, ids)
            if (!bound) return prev
            const last = prev[prev.length - 1]
            return [
              ...draft,
              {
                ...(last?.role === 'assistant' ? last : assistantMsg),
                id: bound.id,
                replyToMessageId: bound.replyToMessageId,
                sources: last?.sources?.length ? last.sources : pendingSources,
              },
            ]
          })
        },
      },
    )
  }

  async function handleSend() {
    const text = input.trim()
    if (!text || !effectiveKbId || streaming || loadingHistory) return
    setInput('')
    let sid = activeSessionId
    if (!sid) {
      try {
        const created = await createRagSession({
          kbId: effectiveKbId,
          title: text.slice(0, 24),
          modelName: newSessionModel || undefined,
        })
        sid = created.id
        activeSessionRef.current = sid
        setActiveSessionId(sid)
        void qc.invalidateQueries({ queryKey: ['rag', 'sessions', effectiveKbId] })
      } catch (err) {
        toast.error(err instanceof Error ? err.message : '创建问答会话失败')
        return
      }
    }
    await runTurn(sid, text)
  }

  return (
    <div className="flex h-full min-h-0">
      <aside className="flex w-68 shrink-0 flex-col border-r border-line bg-surface">
        <div className="space-y-2 border-b border-line p-3">
          <Select
            aria-label="选择知识库"
            value={effectiveKbId ?? ''}
            onChange={(e) => handleKbChange(Number(e.target.value))}
          >
            {(kbQuery.data ?? []).map((kb) => (
              <option key={kb.id} value={kb.id}>
                {kb.kbName}
              </option>
            ))}
          </Select>
          <Button
            className="w-full"
            disabled={!effectiveKbId || createSessionMutation.isPending}
            onClick={() => createSessionMutation.mutate()}
          >
            <MessageSquarePlus className="h-4 w-4" />
            新建问答会话
          </Button>
        </div>
        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          {sortedSessions.map((s) => (
            <div
              key={s.id}
              className={cn(
                'group flex items-center justify-between gap-1 rounded-lg px-2.5 py-2 text-sm',
                s.id === activeSessionId
                  ? 'bg-accent text-accent-fg font-medium'
                  : 'text-ink-muted hover:bg-surface-sunken hover:text-ink',
              )}
            >
              <button
                type="button"
                className="flex min-w-0 flex-1 items-center gap-1.5 truncate text-left cursor-pointer"
                onClick={() => void selectSession(s)}
              >
                {s.pinned ? <Pin className="h-3 w-3 shrink-0 text-primary" /> : null}
                {s.favorite ? (
                  <Star className="h-3 w-3 shrink-0 text-warning fill-warning" />
                ) : null}
                <span className="truncate">{s.title || '未命名问答'}</span>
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
                  aria-label="重命名问答会话"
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
                  aria-label="删除问答会话"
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
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-surface px-4 py-2.5">
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium text-ink">
              {activeSession?.title || '知识库问答'}
            </span>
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
          {activeSession ? (
            <div className="flex items-center gap-1.5">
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
              <Button
                variant="outline"
                size="sm"
                disabled={streaming || clearMutation.isPending}
                onClick={() => {
                  if (window.confirm('确认清空当前问答会话的全部消息？')) clearMutation.mutate()
                }}
              >
                <Eraser className="h-3.5 w-3.5" />
                清空
              </Button>
            </div>
          ) : null}
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-6">
          <div className="mx-auto max-w-3xl space-y-5">
            {loadingHistory ? (
              <div className="py-12 text-center text-sm text-ink-muted">正在加载历史…</div>
            ) : messages.length === 0 ? (
              <div className="py-16 text-center text-sm text-ink-muted">
                向选定知识库提问，回答将附带页码、Sheet、原文摘录与实体关系溯源
              </div>
            ) : (
              messages.map((msg, idx) => {
                const isLast = idx === messages.length - 1
                const target = regenerationTarget(messages, idx)
                return (
                  <div
                    key={msg.id ?? `${msg.role}-${idx}`}
                    className={cn(
                      'flex flex-col gap-2',
                      msg.role === 'user' ? 'items-end' : 'items-start',
                    )}
                  >
                    <div
                      className={cn(
                        'max-w-[88%] rounded-2xl px-4 py-3',
                        msg.role === 'user'
                          ? 'bg-primary text-primary-fg text-sm whitespace-pre-wrap'
                          : 'border border-line bg-surface text-ink shadow-[var(--shadow-panel)]',
                      )}
                    >
                      {msg.role === 'assistant' ? (
                        <MarkdownView
                          content={msg.content || (streaming && isLast ? '检索并生成中…' : '')}
                          caret={streaming && isLast ? 'blink' : 'none'}
                        />
                      ) : (
                        msg.content
                      )}
                    </div>

                    {msg.role === 'assistant' && msg.sources && msg.sources.length > 0 ? (
                      <div className="w-full max-w-[88%] rounded-xl border border-line bg-surface-sunken/70 p-3 text-xs space-y-2">
                        <div className="font-semibold text-ink">
                          引用来源 ({msg.sources.length})
                        </div>
                        {msg.sources.map((src, sIdx) => (
                          <div
                            key={src.chunk_id ?? `${src.document_id}-${sIdx}`}
                            className="rounded-lg border border-line bg-surface p-2.5 space-y-1"
                          >
                            <div className="flex flex-wrap items-center gap-1.5 font-medium text-ink">
                              <span>{src.file_name || `来源 #${sIdx + 1}`}</span>
                              {src.source_kind ? (
                                <Badge variant="outline">{src.source_kind}</Badge>
                              ) : null}
                              {src.page_no != null ? (
                                <Badge variant="secondary">第 {src.page_no} 页</Badge>
                              ) : null}
                              {src.sheet_name ? (
                                <Badge variant="secondary">Sheet: {src.sheet_name}</Badge>
                              ) : null}
                              {src.section_title ? (
                                <Badge variant="secondary">{src.section_title}</Badge>
                              ) : null}
                              {src.start_offset != null && src.end_offset != null ? (
                                <Badge variant="outline">
                                  offset {src.start_offset}-{src.end_offset}
                                </Badge>
                              ) : null}
                              {src.cited ? <Badge variant="success">已引用</Badge> : null}
                            </div>
                            <p className="line-clamp-3 text-ink-muted">
                              {src.quote || src.content}
                            </p>
                            {src.entities && src.entities.length > 0 ? (
                              <div className="flex flex-wrap gap-1 pt-1">
                                {src.entities.map((ent) => (
                                  <Badge key={ent} variant="secondary">
                                    {ent}
                                  </Badge>
                                ))}
                              </div>
                            ) : null}
                          </div>
                        ))}
                      </div>
                    ) : null}

                    <div className="flex items-center gap-2 px-1 text-[11px] text-ink-muted">
                      {target && !streaming ? (
                        <button
                          type="button"
                          onClick={() =>
                            void runTurn(activeSessionId!, target.user.content, {
                              regenerateMessageId: target.assistantId,
                              userMsgOverride: target.user,
                            })
                          }
                          className="inline-flex items-center gap-1 hover:text-ink cursor-pointer"
                        >
                          <RotateCcw className="h-3 w-3" />
                          重新生成
                        </button>
                      ) : null}
                      {msg.id && !streaming && activeSessionId ? (
                        <button
                          type="button"
                          onClick={async () => {
                            await deleteRagMessage(activeSessionId, msg.id!)
                            setMessages((prev) => prev.filter((m) => m.id !== msg.id))
                          }}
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
            <div ref={endRef} />
          </div>
        </div>

        <div className="border-t border-line bg-surface p-4">
          <div className="mx-auto flex max-w-3xl items-end gap-2">
            <Textarea
              rows={2}
              value={input}
              disabled={!effectiveKbId || loadingHistory}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  void handleSend()
                }
              }}
              placeholder="输入知识库问题…"
              className="min-h-[44px] flex-1 resize-none"
            />
            {streaming ? (
              <Button variant="destructive" onClick={() => runRef.current?.stop()}>
                <Square className="h-4 w-4" />
                停止
              </Button>
            ) : (
              <Button
                disabled={!effectiveKbId || !input.trim() || loadingHistory}
                onClick={() => void handleSend()}
              >
                <Send className="h-4 w-4" />
                提问
              </Button>
            )}
          </div>
        </div>
      </section>

      <Dialog open={promptDialogOpen} onOpenChange={setPromptDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>知识库问答系统提示词</DialogTitle>
          </DialogHeader>
          <Textarea
            rows={6}
            value={promptDraft}
            onChange={(e) => setPromptDraft(e.target.value)}
            placeholder="为当前知识库问答会话设定回答规范…"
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

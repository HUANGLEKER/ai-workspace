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
import { Button, ConfirmDialog, InlineAlert, PromptDialog, Tooltip, toast } from '@/components/ui'
import {
  bindTurnIds,
  createConversationRun,
  mergeUsage,
  regenerationTarget,
} from '@/composables/conversationRun'
import {
  ConversationComposer,
  ConversationHeader,
  type ConversationMessage,
  MessageThread,
  SessionSidebar,
  type StarterPrompt,
  SystemPromptDialog,
} from '@/features/conversation'
import { cn } from '@/lib/cn'
import type { ChatSession, MemoryReference, TokenUsage } from '@/types'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Brain, Globe, MessageSquareText } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'

const CHAT_STARTER_PROMPTS: StarterPrompt[] = [
  {
    title: '梳理系统架构方案',
    description: '对比微服务与模块化单体在高并发场景下的演进权衡',
    prompt: '请帮我对比微服务架构与模块化单体在中小团队中的工程权衡，并给出分阶段演进建议。',
  },
  {
    title: '绘制 Mermaid 流程图',
    description: '生成包含重试、熔断与降级路径的服务调用时序图',
    prompt: '请用 Mermaid 绘制一个包含鉴权、限流、超时重试与降级兜底的网关请求时序图。',
  },
  {
    title: '排查接口性能瓶颈',
    description: '按数据库索引、缓存命中与并发锁三个维度给出诊断清单',
    prompt: '线上核心查询接口 P99 延迟突然升高，请给我一份系统化的排查步骤与指标清单。',
  },
  {
    title: '编写边界测试用例',
    description: '针对异步流式接口设计取消、断连与竞态恢复测试矩阵',
    prompt: '请为一个支持 SSE 流式输出和手动停止的对话接口设计完整的边界与竞态测试用例。',
  },
]

export function ChatPage() {
  const qc = useQueryClient()
  const [activeSessionId, setActiveSessionId] = useState<number | undefined>()
  const [newSessionModel, setNewSessionModel] = useState('')
  const [messages, setMessages] = useState<ConversationMessage[]>([])
  const [loadingHistory, setLoadingHistory] = useState(false)
  const [historyError, setHistoryError] = useState<string | null>(null)
  const [input, setInput] = useState('')
  const [streaming, setStreaming] = useState(false)
  const [statusText, setStatusText] = useState('')
  const [webSearch, setWebSearch] = useState(false)
  const [useMemory, setUseMemory] = useState(false)
  const [lastMemories, setLastMemories] = useState<MemoryReference[]>([])

  const [desktopSidebarOpen, setDesktopSidebarOpen] = useState(true)
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false)

  const [promptDialogOpen, setPromptDialogOpen] = useState(false)
  const [promptDraft, setPromptDraft] = useState('')
  const [renameTarget, setRenameTarget] = useState<ChatSession | null>(null)
  const [deleteSessionTarget, setDeleteSessionTarget] = useState<ChatSession | null>(null)
  const [deleteMessageId, setDeleteMessageId] = useState<number | null>(null)
  const [deletingMessage, setDeletingMessage] = useState(false)

  const activeSessionRef = useRef<number | undefined>(activeSessionId)
  activeSessionRef.current = activeSessionId
  const historyReqRef = useRef(0)
  const runRef = useRef<ReturnType<typeof createConversationRun> | null>(null)
  const endRef = useRef<HTMLDivElement>(null)
  const composerRef = useRef<HTMLTextAreaElement>(null)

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

  async function loadSessionMessages(id: number) {
    const reqId = ++historyReqRef.current
    setLoadingHistory(true)
    setHistoryError(null)
    try {
      const list = await listMessages(id)
      if (reqId === historyReqRef.current && activeSessionRef.current === id) {
        setMessages(list)
      }
    } catch (err) {
      if (reqId === historyReqRef.current && activeSessionRef.current === id) {
        const msg = err instanceof Error ? err.message : '加载历史消息失败'
        setHistoryError(msg)
      }
    } finally {
      if (reqId === historyReqRef.current) setLoadingHistory(false)
    }
  }

  async function selectSession(session: ChatSession) {
    if (session.id === activeSessionId) return
    runRef.current?.invalidate()
    setStreaming(false)
    setStatusText('')
    setLastMemories([])
    setActiveSessionId(session.id)
    activeSessionRef.current = session.id
    setMessages([])
    await loadSessionMessages(session.id)
  }

  const createSessionMutation = useMutation({
    mutationFn: () => createSession({ title: '新对话', modelName: newSessionModel || undefined }),
    onSuccess: (created) => {
      qc.setQueryData<ChatSession[]>(['chat', 'sessions'], (prev) => [
        created,
        ...(prev ?? []).filter((s) => s.id !== created.id),
      ])
      void qc.invalidateQueries({ queryKey: ['chat', 'sessions'] })
      runRef.current?.invalidate()
      historyReqRef.current += 1
      setLoadingHistory(false)
      setHistoryError(null)
      setStreaming(false)
      setStatusText('')
      setActiveSessionId(created.id)
      activeSessionRef.current = created.id
      setMessages([])
      setLastMemories([])
    },
  })

  const deleteSessionMutation = useMutation({
    mutationFn: deleteSession,
    onSuccess: (_, deletedId) => {
      if (activeSessionRef.current === deletedId) {
        runRef.current?.invalidate()
        historyReqRef.current += 1
        setLoadingHistory(false)
        setHistoryError(null)
        setStreaming(false)
        setStatusText('')
        setActiveSessionId(undefined)
        activeSessionRef.current = undefined
        setMessages([])
        setLastMemories([])
      }
      setDeleteSessionTarget(null)
      toast.success('会话已删除')
      void qc.invalidateQueries({ queryKey: ['chat', 'sessions'] })
    },
  })

  const renameMutation = useMutation({
    mutationFn: ({ id, title }: { id: number; title: string }) => renameSession(id, title),
    onSuccess: () => {
      setRenameTarget(null)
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
    opts?: { regenerateMessageId?: number; userMsgOverride?: ConversationMessage },
  ) {
    const turn = runRef.current!.start(sessionId)
    setStreaming(true)
    setStatusText('')

    const userMsg: ConversationMessage = opts?.userMsgOverride ?? {
      role: 'user',
      content,
    }
    const assistantMsg: ConversationMessage = {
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
            const updatedAssistant: ConversationMessage = {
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
        qc.setQueryData<ChatSession[]>(['chat', 'sessions'], (prev) => [
          created,
          ...(prev ?? []).filter((s) => s.id !== created.id),
        ])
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

  async function handleConfirmDeleteMessage() {
    if (!activeSessionId || deleteMessageId == null || streaming) return
    setDeletingMessage(true)
    try {
      await deleteChatMessage(activeSessionId, deleteMessageId)
      setMessages((prev) => prev.filter((m) => m.id !== deleteMessageId))
      setDeleteMessageId(null)
      toast.success('消息已删除')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '删除消息失败')
    } finally {
      setDeletingMessage(false)
    }
  }

  function handleSelectStarter(prompt: string) {
    setInput(prompt)
    composerRef.current?.focus()
  }

  return (
    <div className="flex h-full min-h-0 bg-surface">
      <SessionSidebar
        sessions={sortedSessions}
        activeSessionId={activeSessionId}
        loading={sessionsQuery.isLoading}
        error={
          sessionsQuery.isError
            ? sessionsQuery.error instanceof Error
              ? sessionsQuery.error.message
              : '加载会话列表失败'
            : null
        }
        onRetry={() => void sessionsQuery.refetch()}
        creating={createSessionMutation.isPending}
        newButtonLabel="新建对话"
        untitledLabel="未命名对话"
        emptyTitle="暂无对话记录"
        emptyDescription="点击上方按钮或在右侧输入问题即可开始新对话"
        drawerTitle="对话列表"
        drawerDescription="切换历史会话或管理置顶与收藏"
        desktopOpen={desktopSidebarOpen}
        mobileOpen={mobileSidebarOpen}
        onMobileOpenChange={setMobileSidebarOpen}
        onCreate={() => createSessionMutation.mutate()}
        onSelect={(session) => void selectSession(session)}
        onTogglePin={(session) =>
          prefMutation.mutate({
            id: session.id,
            pinned: !session.pinned,
            favorite: session.favorite,
          })
        }
        onToggleFavorite={(session) =>
          prefMutation.mutate({
            id: session.id,
            pinned: session.pinned,
            favorite: !session.favorite,
          })
        }
        onRenameRequest={(session) => setRenameTarget(session)}
        onDeleteRequest={(session) => setDeleteSessionTarget(session)}
      />

      <section className="flex min-w-0 flex-1 flex-col bg-surface">
        <ConversationHeader
          title={activeSession?.title || '新对话'}
          hasActiveSession={Boolean(activeSession)}
          boundModelName={activeSession?.modelName}
          newSessionModel={newSessionModel}
          onNewSessionModelChange={setNewSessionModel}
          models={modelsQuery.data ?? []}
          modelsLoading={modelsQuery.isLoading}
          desktopSidebarOpen={desktopSidebarOpen}
          onToggleDesktopSidebar={() => setDesktopSidebarOpen((v) => !v)}
          onOpenMobileSidebar={() => setMobileSidebarOpen(true)}
          hasSystemPrompt={Boolean(activeSession?.systemPrompt?.trim())}
          onOpenSystemPrompt={() => {
            setPromptDraft(activeSession?.systemPrompt ?? '')
            setPromptDialogOpen(true)
          }}
          extraActions={
            <>
              <Tooltip content={webSearch ? '已开启联网检索' : '开启联网检索增强实时信息'}>
                <Button
                  variant="outline"
                  size="xs"
                  aria-pressed={webSearch}
                  aria-label="联网搜索"
                  className={cn(
                    webSearch && 'border-primary/30 bg-accent text-accent-fg hover:bg-accent',
                  )}
                  onClick={() => setWebSearch((v) => !v)}
                >
                  <Globe className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="hidden sm:inline">联网搜索</span>
                </Button>
              </Tooltip>
              <Tooltip content={useMemory ? '已开启长期记忆召回' : '开启长期记忆上下文增强'}>
                <Button
                  variant="outline"
                  size="xs"
                  aria-pressed={useMemory}
                  aria-label="记忆增强"
                  className={cn(
                    useMemory && 'border-primary/30 bg-accent text-accent-fg hover:bg-accent',
                  )}
                  onClick={() => setUseMemory((v) => !v)}
                >
                  <Brain className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="hidden sm:inline">记忆增强</span>
                </Button>
              </Tooltip>
            </>
          }
        />

        {modelsQuery.isError && !activeSession ? (
          <div className="shrink-0 border-b border-line bg-surface px-4 py-2 sm:px-6">
            <div className="mx-auto max-w-[760px]">
              <InlineAlert
                variant="warning"
                action={
                  <Button variant="outline" size="xs" onClick={() => void modelsQuery.refetch()}>
                    重试
                  </Button>
                }
              >
                模型列表加载失败，新会话将暂使用默认模型
              </InlineAlert>
            </div>
          </div>
        ) : null}

        <MessageThread
          messages={messages}
          loadingHistory={loadingHistory}
          historyError={historyError}
          onRetryHistory={
            activeSessionId ? () => void loadSessionMessages(activeSessionId) : undefined
          }
          streaming={streaming}
          streamingPlaceholder="思考中…"
          statusText={statusText}
          emptyIcon={<MessageSquareText className="h-5 w-5" aria-hidden="true" />}
          emptyTitle="开始新的 AI 对话"
          emptyDescription="支持流式输出、Markdown 代码高亮、Mermaid 图表渲染、联网搜索与长期记忆增强。"
          starterPrompts={CHAT_STARTER_PROMPTS}
          starterDisabled={loadingHistory || streaming}
          onSelectStarter={handleSelectStarter}
          onRegenerate={(idx) => void handleRegenerate(idx)}
          onDeleteMessage={(msgId) => setDeleteMessageId(msgId)}
          memories={lastMemories}
          endRef={endRef}
        />

        <ConversationComposer
          value={input}
          onChange={setInput}
          onSend={() => void handleSend()}
          onStop={() => runRef.current?.stop()}
          streaming={streaming}
          disabled={loadingHistory}
          placeholder="输入消息，Enter 发送，Shift+Enter 换行…"
          submitLabel="发送"
          textareaRef={composerRef}
        />
      </section>

      <SystemPromptDialog
        open={promptDialogOpen}
        onOpenChange={setPromptDialogOpen}
        title="会话系统提示词"
        description="为当前对话设定角色定位、输出格式或约束规则"
        placeholder="为当前会话设定角色或输出规范（留空则使用默认行为）…"
        value={promptDraft}
        onChange={setPromptDraft}
        saving={promptMutation.isPending}
        onSave={() => promptMutation.mutate()}
      />

      <PromptDialog
        open={Boolean(renameTarget)}
        onOpenChange={(open) => {
          if (!open) setRenameTarget(null)
        }}
        title="重命名会话"
        label="会话名称"
        placeholder="输入新的会话名称"
        defaultValue={renameTarget?.title ?? ''}
        maxLength={80}
        loading={renameMutation.isPending}
        onConfirm={(nextTitle) => {
          if (!renameTarget) return
          renameMutation.mutate({ id: renameTarget.id, title: nextTitle })
        }}
      />

      <ConfirmDialog
        open={Boolean(deleteSessionTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteSessionTarget(null)
        }}
        title="删除会话"
        description={`确认删除会话「${deleteSessionTarget?.title || '未命名对话'}」及其全部消息记录？此操作不可撤销。`}
        confirmText="确认删除"
        variant="destructive"
        loading={deleteSessionMutation.isPending}
        onConfirm={() => {
          if (!deleteSessionTarget) return
          deleteSessionMutation.mutate(deleteSessionTarget.id)
        }}
      />

      <ConfirmDialog
        open={deleteMessageId != null}
        onOpenChange={(open) => {
          if (!open) setDeleteMessageId(null)
        }}
        title="删除消息"
        description="确认删除此条消息？删除后将无法在当前会话中恢复。"
        confirmText="确认删除"
        variant="destructive"
        loading={deletingMessage}
        onConfirm={() => void handleConfirmDeleteMessage()}
      />
    </div>
  )
}

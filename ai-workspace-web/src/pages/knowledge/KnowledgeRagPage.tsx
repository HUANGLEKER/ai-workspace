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
import {
  Button,
  ConfirmDialog,
  ErrorState,
  InlineAlert,
  PromptDialog,
  Select,
  Skeleton,
  toast,
} from '@/components/ui'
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
  RagCitationInspector,
  SessionSidebar,
  type StarterPrompt,
  SystemPromptDialog,
} from '@/features/conversation'
import type { RagSession, RagSource, TokenUsage } from '@/types'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { BookOpenCheck } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'

const RAG_STARTER_PROMPTS: StarterPrompt[] = [
  {
    title: '提炼文档核心结论',
    description: '汇总当前知识库中的关键概念、架构要点与核心规范',
    prompt: '请基于当前知识库资料，提炼最核心的结论与关键规范，并标注对应出处。',
  },
  {
    title: '定位参数与配置说明',
    description: '查找文档或表格中的关键配置项、阈值及约束条件',
    prompt: '请查找知识库中涉及的关键配置参数、默认值和限制条件，并列出对应文档页码或表格。',
  },
  {
    title: '对比流程与变更差异',
    description: '梳理不同版本或模块之间的职责边界与流程差异',
    prompt: '请对比知识库中描述的主要流程差异或版本变更点，并附上原文摘录依据。',
  },
  {
    title: '排查常见问题与风险',
    description: '检索已知故障排查步骤、注意事项与应急处理方式',
    prompt: '知识库中提到了哪些常见问题、注意事项或风险边界？请逐条总结并标注来源。',
  },
]

function isDesktopXl(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return true
  return window.matchMedia('(min-width: 1280px)').matches
}

function findLatestSourcedIndex(list: ConversationMessage[]): number | null {
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const m = list[i]
    if (m.role === 'assistant' && m.sources && m.sources.length > 0) {
      return i
    }
  }
  return null
}

function parseInitialKbId(): number | undefined {
  if (typeof window === 'undefined') return undefined
  const raw = new URLSearchParams(window.location.search).get('kbId')
  if (!raw) return undefined
  const parsed = Number(raw)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined
}

export function KnowledgeRagPage() {
  const qc = useQueryClient()
  const [selectedKbId, setSelectedKbId] = useState<number | undefined>(parseInitialKbId)
  const [activeSessionId, setActiveSessionId] = useState<number | undefined>()
  const [newSessionModel, setNewSessionModel] = useState('')
  const [messages, setMessages] = useState<ConversationMessage[]>([])
  const [loadingHistory, setLoadingHistory] = useState(false)
  const [historyError, setHistoryError] = useState<string | null>(null)
  const [input, setInput] = useState('')
  const [streaming, setStreaming] = useState(false)
  const [statusText, setStatusText] = useState('')

  const [desktopSidebarOpen, setDesktopSidebarOpen] = useState(true)
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false)

  const [inspectedMsgIdx, setInspectedMsgIdx] = useState<number | null>(null)
  const [inspectedSrcIdx, setInspectedSrcIdx] = useState<number | null>(null)
  const [inspectorDesktopOpen, setInspectorDesktopOpen] = useState(false)
  const [inspectorMobileOpen, setInspectorMobileOpen] = useState(false)
  const inspectorDismissedRef = useRef(false)

  const [promptDialogOpen, setPromptDialogOpen] = useState(false)
  const [promptDraft, setPromptDraft] = useState('')
  const [renameTarget, setRenameTarget] = useState<RagSession | null>(null)
  const [deleteSessionTarget, setDeleteSessionTarget] = useState<RagSession | null>(null)
  const [clearDialogOpen, setClearDialogOpen] = useState(false)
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

  useEffect(() => () => runRef.current?.dispose(), [])

  const kbQuery = useQuery({ queryKey: ['kb', 'list'], queryFn: listKnowledgeBases })
  const modelsQuery = useQuery({ queryKey: ['chat', 'models'], queryFn: listModels })
  const effectiveKbId = useMemo(() => {
    const kbs = kbQuery.data
    if (!kbs || kbs.length === 0) return selectedKbId
    if (selectedKbId != null && kbs.some((kb) => kb.id === selectedKbId)) {
      return selectedKbId
    }
    return kbs[0]?.id
  }, [kbQuery.data, selectedKbId])
  const effectiveKbRef = useRef<number | undefined>(effectiveKbId)
  effectiveKbRef.current = effectiveKbId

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
  const activeKb = (kbQuery.data ?? []).find((kb) => kb.id === effectiveKbId)

  const resolvedInspectedMsgIdx = useMemo(() => {
    if (inspectedMsgIdx != null) {
      const candidate = messages[inspectedMsgIdx]
      if (candidate?.role === 'assistant' && candidate.sources && candidate.sources.length > 0) {
        return inspectedMsgIdx
      }
    }
    return findLatestSourcedIndex(messages)
  }, [inspectedMsgIdx, messages])

  const activeInspectorSources: RagSource[] = useMemo(() => {
    if (resolvedInspectedMsgIdx == null) return []
    return messages[resolvedInspectedMsgIdx]?.sources ?? []
  }, [resolvedInspectedMsgIdx, messages])

  function resetInspector() {
    setInspectedMsgIdx(null)
    setInspectedSrcIdx(null)
    setInspectorDesktopOpen(false)
    setInspectorMobileOpen(false)
  }

  function handleKbChange(nextKbId: number) {
    runRef.current?.invalidate()
    historyReqRef.current += 1
    setLoadingHistory(false)
    setHistoryError(null)
    setStreaming(false)
    setStatusText('')
    setSelectedKbId(nextKbId)
    effectiveKbRef.current = nextKbId
    setActiveSessionId(undefined)
    activeSessionRef.current = undefined
    setMessages([])
    inspectorDismissedRef.current = false
    resetInspector()
  }

  async function loadSessionMessages(sessionId: number, expectedKbId: number | undefined) {
    const reqId = ++historyReqRef.current
    setLoadingHistory(true)
    setHistoryError(null)
    try {
      const list = await listRagMessages(sessionId)
      if (
        reqId === historyReqRef.current &&
        activeSessionRef.current === sessionId &&
        effectiveKbRef.current === expectedKbId
      ) {
        setMessages(list)
        const latestIdx = findLatestSourcedIndex(list)
        if (latestIdx != null) {
          setInspectedMsgIdx(latestIdx)
          setInspectedSrcIdx(null)
          if (!inspectorDismissedRef.current) {
            setInspectorDesktopOpen(true)
          }
        } else {
          resetInspector()
        }
      }
    } catch (err) {
      if (reqId === historyReqRef.current && activeSessionRef.current === sessionId) {
        const msg = err instanceof Error ? err.message : '加载问答历史失败'
        setHistoryError(msg)
      }
    } finally {
      if (reqId === historyReqRef.current) setLoadingHistory(false)
    }
  }

  async function selectSession(session: RagSession) {
    if (session.kbId !== effectiveKbId) return
    if (session.id === activeSessionId) return
    runRef.current?.invalidate()
    setStreaming(false)
    setStatusText('')
    setActiveSessionId(session.id)
    activeSessionRef.current = session.id
    setMessages([])
    resetInspector()
    await loadSessionMessages(session.id, effectiveKbId)
  }

  const createSessionMutation = useMutation({
    mutationFn: () =>
      createRagSession({
        kbId: effectiveKbId!,
        title: '知识库新对话',
        modelName: newSessionModel || undefined,
      }),
    onSuccess: (created) => {
      qc.setQueryData<RagSession[]>(['rag', 'sessions', created.kbId], (prev) => [
        created,
        ...(prev ?? []).filter((s) => s.id !== created.id),
      ])
      void qc.invalidateQueries({ queryKey: ['rag', 'sessions', created.kbId] })
      if (effectiveKbRef.current !== created.kbId) return
      runRef.current?.invalidate()
      historyReqRef.current += 1
      setLoadingHistory(false)
      setHistoryError(null)
      setStreaming(false)
      setStatusText('')
      setActiveSessionId(created.id)
      activeSessionRef.current = created.id
      setMessages([])
      resetInspector()
    },
  })

  const deleteSessionMutation = useMutation({
    mutationFn: deleteRagSession,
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
        resetInspector()
      }
      setDeleteSessionTarget(null)
      toast.success('问答会话已删除')
      void qc.invalidateQueries({ queryKey: ['rag', 'sessions', effectiveKbId] })
    },
  })

  const renameMutation = useMutation({
    mutationFn: ({ id, title }: { id: number; title: string }) => renameRagSession(id, title),
    onSuccess: () => {
      setRenameTarget(null)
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
      setClearDialogOpen(false)
      setMessages([])
      resetInspector()
      toast.success('已清空当前问答记录')
    },
  })

  async function runTurn(
    sessionId: number,
    question: string,
    opts?: {
      regenerateMessageId?: number
      userMsgOverride?: ConversationMessage
      boundModel?: string
    },
  ) {
    const turn = runRef.current!.start(sessionId)
    setStreaming(true)
    setStatusText('')

    const userMsg: ConversationMessage = opts?.userMsgOverride ?? {
      role: 'user',
      content: question,
    }
    const assistantMsg: ConversationMessage = {
      role: 'assistant',
      content: '',
      sources: [],
      usage: null,
    }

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
        model: activeSession?.modelName || opts?.boundModel || newSessionModel || undefined,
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
          const lastIdx = next.length - 1
          const last = next[lastIdx]
          if (last && last.role === 'assistant') {
            next[lastIdx] = { ...last, sources }
          }
          return next
        })
        if (sources.length > 0) {
          setInspectedMsgIdx(null)
          setInspectedSrcIdx(null)
          if (!inspectorDismissedRef.current) {
            setInspectorDesktopOpen(true)
          }
        }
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
      {
        isActive: turn.active,
        onStatus: (s) => {
          if (turn.active()) setStatusText(s)
        },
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
            void qc.invalidateQueries({ queryKey: ['rag', 'sessions', effectiveKbRef.current] })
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
          if (pendingSources.length > 0) {
            setInspectedMsgIdx(null)
          }
        },
      },
    )
  }

  async function handleSend() {
    const text = input.trim()
    if (!text || !effectiveKbId || streaming || loadingHistory) return
    if (activeSessionId && (!activeSession || activeSession.kbId !== effectiveKbId)) return
    setInput('')
    let sid = activeSessionId
    let boundModel: string | undefined = activeSession?.modelName
    if (!sid) {
      try {
        const created = await createRagSession({
          kbId: effectiveKbId,
          title: text.slice(0, 24),
          modelName: newSessionModel || undefined,
        })
        if (effectiveKbRef.current !== created.kbId) return
        sid = created.id
        boundModel = created.modelName
        activeSessionRef.current = sid
        setActiveSessionId(sid)
        qc.setQueryData<RagSession[]>(['rag', 'sessions', created.kbId], (prev) => [
          created,
          ...(prev ?? []).filter((s) => s.id !== created.id),
        ])
        void qc.invalidateQueries({ queryKey: ['rag', 'sessions', created.kbId] })
      } catch (err) {
        toast.error(err instanceof Error ? err.message : '创建问答会话失败')
        return
      }
    }
    await runTurn(sid, text, { boundModel })
  }

  async function handleRegenerate(index: number) {
    if (!activeSessionId || !effectiveKbId || streaming || loadingHistory) return
    if (activeSessionId && (!activeSession || activeSession.kbId !== effectiveKbId)) return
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
      await deleteRagMessage(activeSessionId, deleteMessageId)
      setMessages((prev) => prev.filter((m) => m.id !== deleteMessageId))
      setInspectedMsgIdx(null)
      setInspectedSrcIdx(null)
      setDeleteMessageId(null)
      toast.success('消息已删除')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '删除消息失败')
    } finally {
      setDeletingMessage(false)
    }
  }

  function handleInspectSource(messageIndex: number, sourceIndex?: number) {
    setInspectedMsgIdx(messageIndex)
    setInspectedSrcIdx(sourceIndex ?? 0)
    inspectorDismissedRef.current = false
    if (isDesktopXl()) {
      setInspectorDesktopOpen(true)
    } else {
      setInspectorMobileOpen(true)
    }
  }

  function handleToggleInspector() {
    if (isDesktopXl()) {
      setInspectorDesktopOpen((prev) => {
        const next = !prev
        inspectorDismissedRef.current = !next
        return next
      })
    } else {
      setInspectorMobileOpen((prev) => !prev)
    }
  }

  function handleSelectStarter(prompt: string) {
    setInput(prompt)
    composerRef.current?.focus()
  }

  const kbSelectorSlot = (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-[11px] font-medium text-ink-muted">
        <span>当前知识库</span>
        {activeKb?.documentCount != null ? (
          <span className="tabular-nums">{activeKb.documentCount} 篇文档</span>
        ) : null}
      </div>
      {kbQuery.isLoading ? (
        <Skeleton className="h-8 w-full bg-surface" />
      ) : kbQuery.isError ? (
        <ErrorState
          compact
          title="知识库加载失败"
          message={kbQuery.error instanceof Error ? kbQuery.error.message : '无法获取知识库列表'}
          onRetry={() => void kbQuery.refetch()}
        />
      ) : (kbQuery.data ?? []).length === 0 ? (
        <InlineAlert variant="info">暂无可用知识库，请先创建知识库并导入文档</InlineAlert>
      ) : (
        <Select
          size="sm"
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
      )}
    </div>
  )

  return (
    <div className="flex h-full min-h-0 bg-surface">
      <SessionSidebar
        sessions={effectiveKbId ? sortedSessions : []}
        activeSessionId={activeSessionId}
        loading={Boolean(effectiveKbId) && sessionsQuery.isLoading}
        error={
          sessionsQuery.isError
            ? sessionsQuery.error instanceof Error
              ? sessionsQuery.error.message
              : '加载问答会话失败'
            : null
        }
        onRetry={() => void sessionsQuery.refetch()}
        creating={createSessionMutation.isPending}
        createDisabled={!effectiveKbId}
        newButtonLabel="新建问答会话"
        untitledLabel="未命名问答"
        emptyTitle="当前知识库暂无会话"
        emptyDescription="选择知识库后点击上方按钮或在右侧直接提问"
        drawerTitle="知识库问答会话"
        drawerDescription="切换知识库与历史问答记录"
        desktopOpen={desktopSidebarOpen}
        mobileOpen={mobileSidebarOpen}
        onMobileOpenChange={setMobileSidebarOpen}
        topSlot={kbSelectorSlot}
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
          title={activeSession?.title || (activeKb ? `${activeKb.kbName} · 问答` : '知识库问答')}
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
          onClearMessages={() => setClearDialogOpen(true)}
          clearDisabled={streaming || clearMutation.isPending || messages.length === 0}
          clearing={clearMutation.isPending}
          showInspectorToggle={activeInspectorSources.length > 0 || inspectorDesktopOpen}
          inspectorOpen={inspectorDesktopOpen || inspectorMobileOpen}
          inspectorSourceCount={activeInspectorSources.length}
          onToggleInspector={handleToggleInspector}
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
            activeSessionId
              ? () => void loadSessionMessages(activeSessionId, effectiveKbId)
              : undefined
          }
          streaming={streaming}
          streamingPlaceholder="检索并生成中…"
          statusText={statusText}
          emptyIcon={<BookOpenCheck className="h-5 w-5" aria-hidden="true" />}
          emptyTitle={activeKb ? `向「${activeKb.kbName}」提问` : '知识库 RAG 问答'}
          emptyDescription="回答基于选定知识库文档检索生成，并自动附带页码、Sheet、原文偏移量、OCR 与实体关系溯源。"
          starterPrompts={RAG_STARTER_PROMPTS}
          starterDisabled={!effectiveKbId || loadingHistory || streaming}
          onSelectStarter={handleSelectStarter}
          onRegenerate={(idx) => void handleRegenerate(idx)}
          onDeleteMessage={(msgId) => setDeleteMessageId(msgId)}
          inspectedMessageIndex={resolvedInspectedMsgIdx}
          inspectedSourceIndex={inspectedSrcIdx}
          onInspectSource={handleInspectSource}
          endRef={endRef}
        />

        <ConversationComposer
          value={input}
          onChange={setInput}
          onSend={() => void handleSend()}
          onStop={() => runRef.current?.stop()}
          streaming={streaming}
          disabled={!effectiveKbId || loadingHistory}
          placeholder={
            effectiveKbId
              ? '输入知识库问题，Enter 发送，Shift+Enter 换行…'
              : '请先在左侧选择知识库…'
          }
          submitLabel="提问"
          textareaRef={composerRef}
        />
      </section>

      <RagCitationInspector
        sources={activeInspectorSources}
        highlightedIndex={inspectedSrcIdx}
        desktopOpen={inspectorDesktopOpen}
        mobileOpen={inspectorMobileOpen}
        onCloseDesktop={() => {
          inspectorDismissedRef.current = true
          setInspectorDesktopOpen(false)
        }}
        onMobileOpenChange={setInspectorMobileOpen}
      />

      <SystemPromptDialog
        open={promptDialogOpen}
        onOpenChange={setPromptDialogOpen}
        title="知识库问答系统提示词"
        description="为当前知识库问答会话设定回答风格、引用要求或拒答规则"
        placeholder="为当前知识库问答会话设定回答规范（留空则使用默认行为）…"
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
        title="重命名问答会话"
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
        title="删除问答会话"
        description={`确认删除问答会话「${deleteSessionTarget?.title || '未命名问答'}」及其全部问答记录？此操作不可撤销。`}
        confirmText="确认删除"
        variant="destructive"
        loading={deleteSessionMutation.isPending}
        onConfirm={() => {
          if (!deleteSessionTarget) return
          deleteSessionMutation.mutate(deleteSessionTarget.id)
        }}
      />

      <ConfirmDialog
        open={clearDialogOpen}
        onOpenChange={setClearDialogOpen}
        title="清空问答记录"
        description="确认清空当前问答会话的全部历史消息？清空后无法恢复。"
        confirmText="确认清空"
        variant="destructive"
        loading={clearMutation.isPending}
        onConfirm={() => clearMutation.mutate()}
      />

      <ConfirmDialog
        open={deleteMessageId != null}
        onOpenChange={(open) => {
          if (!open) setDeleteMessageId(null)
        }}
        title="删除消息"
        description="确认删除此条问答消息？删除后将无法恢复。"
        confirmText="确认删除"
        variant="destructive"
        loading={deletingMessage}
        onConfirm={() => void handleConfirmDeleteMessage()}
      />
    </div>
  )
}

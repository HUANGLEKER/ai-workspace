import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { BookOpenCheck } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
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
  ConversationComposer,
  ConversationHeader,
  type ConversationMessage,
  MessageThread,
  RagCitationInspector,
  SessionSidebar,
  type StarterPrompt,
  SystemPromptDialog,
  useConversationWorkspace,
} from '@/features/conversation'
import type { RagSession, RagSource } from '@/types'
import { getErrorMessage } from '@/utils/format'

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

  const [inspectedMsgIdx, setInspectedMsgIdx] = useState<number | null>(null)
  const [inspectedSrcIdx, setInspectedSrcIdx] = useState<number | null>(null)
  const [inspectorDesktopOpen, setInspectorDesktopOpen] = useState(false)
  const [inspectorMobileOpen, setInspectorMobileOpen] = useState(false)
  const inspectorDismissedRef = useRef(false)
  const [clearDialogOpen, setClearDialogOpen] = useState(false)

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

  function resetInspector() {
    setInspectedMsgIdx(null)
    setInspectedSrcIdx(null)
    setInspectorDesktopOpen(false)
    setInspectorMobileOpen(false)
  }

  const workspace = useConversationWorkspace<RagSession>({
    sessions: effectiveKbId ? sessionsQuery.data : [],
    sessionsQueryKey: ['rag', 'sessions', effectiveKbId],
    getSessionCacheKey: (session) => ['rag', 'sessions', session.kbId],
    defaultSessionTitle: '知识库新对话',
    historyErrorFallback: '加载问答历史失败',
    sessionDeletedMessage: '问答会话已删除',
    promptSavedMessage: '问答系统提示词已保存',
    initialAssistantFields: { sources: [] },
    getContextKey: () => effectiveKbRef.current,
    canSelectSession: (session) => session.kbId === effectiveKbRef.current,
    canSend: (activeSession, activeSessionId) => {
      const kbId = effectiveKbRef.current
      if (!kbId) return false
      if (activeSessionId && (!activeSession || activeSession.kbId !== kbId)) return false
      return true
    },
    isCreatedSessionCurrent: (created) => effectiveKbRef.current === created.kbId,
    onWorkspaceReset: resetInspector,
    onHistoryLoaded: (list) => {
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
    },
    onMessageDeleted: () => {
      setInspectedMsgIdx(null)
      setInspectedSrcIdx(null)
    },
    listMessages: listRagMessages,
    createSession: ({ title, modelName }) =>
      createRagSession({
        kbId: effectiveKbRef.current!,
        title,
        modelName,
      }),
    deleteSession: deleteRagSession,
    renameSession: renameRagSession,
    updatePreferences: updateRagSessionPreferences,
    updatePrompt: updateRagSessionPrompt,
    deleteMessage: deleteRagMessage,
    streamTurn: async ({
      sessionId,
      content,
      signal,
      isActive,
      regenerateMessageId,
      boundModel,
      callbacks,
    }) => {
      let pendingSources: RagSource[] = []
      await ragChatStream(
        {
          sessionId,
          question: content,
          regenerateMessageId,
          model: boundModel || undefined,
        },
        callbacks.onChunk,
        (sources) => {
          if (!isActive()) return
          pendingSources = sources
          callbacks.onSources(sources)
          if (sources.length > 0) {
            setInspectedMsgIdx(null)
            setInspectedSrcIdx(null)
            if (!inspectorDismissedRef.current) {
              setInspectorDesktopOpen(true)
            }
          }
        },
        callbacks.onDone,
        callbacks.onError,
        signal,
        {
          isActive,
          onStatus: callbacks.onStatus,
          onUsageRound: callbacks.onUsageRound,
          onUsage: callbacks.onUsage,
          onTitle: () => {
            if (isActive()) {
              void qc.invalidateQueries({ queryKey: ['rag', 'sessions', effectiveKbRef.current] })
            }
          },
          onMessageIds: (ids) => {
            callbacks.onMessageIds(
              ids,
              pendingSources.length > 0 ? { sources: pendingSources } : undefined,
            )
            if (isActive() && pendingSources.length > 0) {
              setInspectedMsgIdx(null)
            }
          },
        },
      )
    },
  })

  const activeKb = (kbQuery.data ?? []).find((kb) => kb.id === effectiveKbId)

  const resolvedInspectedMsgIdx = useMemo(() => {
    if (inspectedMsgIdx != null) {
      const candidate = workspace.messages[inspectedMsgIdx]
      if (candidate?.role === 'assistant' && candidate.sources && candidate.sources.length > 0) {
        return inspectedMsgIdx
      }
    }
    return findLatestSourcedIndex(workspace.messages)
  }, [inspectedMsgIdx, workspace.messages])

  const activeInspectorSources: RagSource[] = useMemo(() => {
    if (resolvedInspectedMsgIdx == null) return []
    return workspace.messages[resolvedInspectedMsgIdx]?.sources ?? []
  }, [resolvedInspectedMsgIdx, workspace.messages])

  function handleKbChange(nextKbId: number) {
    setSelectedKbId(nextKbId)
    effectiveKbRef.current = nextKbId
    inspectorDismissedRef.current = false
    workspace.resetWorkspace()
  }

  const clearMutation = useMutation({
    mutationFn: () => {
      workspace.handleStop()
      return clearRagMessages(workspace.activeSessionId!)
    },
    onSuccess: () => {
      const sid = workspace.activeSessionId
      setClearDialogOpen(false)
      workspace.resetWorkspace({ sessionId: sid })
      resetInspector()
      toast.success('已清空当前问答记录')
    },
  })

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

  const kbSelectorSlot = (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-[11px] font-medium text-ink-muted">
        <span>当前知识库</span>
        {activeKb?.documentCount != null ? (
          <span className="tabular-nums">{activeKb.documentCount} 篇文档</span>
        ) : null}
      </div>
      {kbQuery.isLoading ? (
        <Skeleton className="h-8 w-full" />
      ) : kbQuery.isError ? (
        <ErrorState
          compact
          title="知识库加载失败"
          message={getErrorMessage(kbQuery.error, '无法获取知识库列表')}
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
    <div className="flex h-full min-h-0 bg-canvas">
      <SessionSidebar
        sessions={effectiveKbId ? workspace.sortedSessions : []}
        activeSessionId={workspace.activeSessionId}
        loading={Boolean(effectiveKbId) && sessionsQuery.isLoading}
        error={
          sessionsQuery.isError ? getErrorMessage(sessionsQuery.error, '加载问答会话失败') : null
        }
        onRetry={() => void sessionsQuery.refetch()}
        creating={workspace.createSessionMutation.isPending}
        createDisabled={!effectiveKbId}
        newButtonLabel="新建问答会话"
        untitledLabel="未命名问答"
        emptyTitle="当前知识库暂无会话"
        emptyDescription="选择知识库后点击上方按钮或在右侧直接提问"
        drawerTitle="知识库问答会话"
        drawerDescription="切换知识库与历史问答记录"
        desktopOpen={workspace.desktopSidebarOpen}
        mobileOpen={workspace.mobileSidebarOpen}
        onMobileOpenChange={workspace.setMobileSidebarOpen}
        topSlot={kbSelectorSlot}
        onCreate={() => workspace.createSessionMutation.mutate()}
        onSelect={(session) => void workspace.selectSession(session)}
        onTogglePin={(session) =>
          workspace.prefMutation.mutate({
            id: session.id,
            pinned: !session.pinned,
            favorite: session.favorite,
          })
        }
        onToggleFavorite={(session) =>
          workspace.prefMutation.mutate({
            id: session.id,
            pinned: session.pinned,
            favorite: !session.favorite,
          })
        }
        onRenameRequest={(session) => workspace.setRenameTarget(session)}
        onDeleteRequest={(session) => workspace.setDeleteSessionTarget(session)}
      />

      <section className="flex min-w-0 flex-1 flex-col bg-canvas">
        <ConversationHeader
          title={
            workspace.activeSession?.title ||
            (activeKb ? `${activeKb.kbName} · 问答` : '知识库问答')
          }
          hasActiveSession={Boolean(workspace.activeSession)}
          boundModelName={workspace.activeSession?.modelName}
          newSessionModel={workspace.newSessionModel}
          onNewSessionModelChange={workspace.setNewSessionModel}
          models={modelsQuery.data ?? []}
          modelsLoading={modelsQuery.isLoading}
          desktopSidebarOpen={workspace.desktopSidebarOpen}
          mobileSidebarOpen={workspace.mobileSidebarOpen}
          onToggleDesktopSidebar={() => workspace.setDesktopSidebarOpen((v) => !v)}
          onOpenMobileSidebar={() => workspace.setMobileSidebarOpen(true)}
          hasSystemPrompt={Boolean(workspace.activeSession?.systemPrompt?.trim())}
          onOpenSystemPrompt={workspace.openSystemPrompt}
          onClearMessages={() => setClearDialogOpen(true)}
          clearDisabled={
            workspace.streaming || clearMutation.isPending || workspace.messages.length === 0
          }
          clearing={clearMutation.isPending}
          showInspectorToggle={activeInspectorSources.length > 0 || inspectorDesktopOpen}
          inspectorOpen={inspectorDesktopOpen || inspectorMobileOpen}
          inspectorSourceCount={activeInspectorSources.length}
          onToggleInspector={handleToggleInspector}
        />

        {modelsQuery.isError && !workspace.activeSession ? (
          <div className="shrink-0 border-b border-line bg-surface px-4 py-2 sm:px-6">
            <div className="mx-auto max-w-[740px]">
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
          messages={workspace.messages}
          loadingHistory={workspace.loadingHistory}
          historyError={workspace.historyError}
          onRetryHistory={
            workspace.activeSessionId
              ? () => void workspace.loadSessionMessages(workspace.activeSessionId!)
              : undefined
          }
          streaming={workspace.streaming}
          streamingPlaceholder="检索并生成中…"
          statusText={workspace.statusText}
          emptyIcon={<BookOpenCheck className="h-5 w-5" aria-hidden="true" />}
          emptyTitle={activeKb ? `向「${activeKb.kbName}」提问` : '知识库 RAG 问答'}
          emptyDescription="基于选定知识库文档检索生成回答，附带页码、表格、偏移量与实体关系溯源"
          starterPrompts={RAG_STARTER_PROMPTS}
          starterDisabled={!effectiveKbId || workspace.loadingHistory || workspace.streaming}
          onSelectStarter={workspace.handleSelectStarter}
          onRegenerate={(idx) => void workspace.handleRegenerate(idx)}
          onDeleteMessage={(msgId) => workspace.setDeleteMessageId(msgId)}
          inspectedMessageIndex={resolvedInspectedMsgIdx}
          inspectedSourceIndex={inspectedSrcIdx}
          onInspectSource={handleInspectSource}
        />

        <ConversationComposer
          value={workspace.input}
          onChange={workspace.setInput}
          onSend={() => void workspace.handleSend()}
          onStop={workspace.handleStop}
          streaming={workspace.streaming}
          disabled={!effectiveKbId || workspace.loadingHistory}
          placeholder={
            effectiveKbId
              ? '输入知识库问题，Enter 发送，Shift+Enter 换行…'
              : '请先在左侧选择知识库…'
          }
          submitLabel="提问"
          textareaRef={workspace.composerRef}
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
        open={workspace.promptDialogOpen}
        onOpenChange={workspace.setPromptDialogOpen}
        title="知识库问答系统提示词"
        description="为当前知识库问答会话设定回答风格、引用要求或拒答规则"
        placeholder="为当前知识库问答会话设定回答规范（留空则使用默认行为）…"
        value={workspace.promptDraft}
        onChange={workspace.setPromptDraft}
        saving={workspace.promptMutation.isPending}
        onSave={() => workspace.promptMutation.mutate()}
      />

      <PromptDialog
        open={Boolean(workspace.renameTarget)}
        onOpenChange={(open) => {
          if (!open) workspace.setRenameTarget(null)
        }}
        title="重命名问答会话"
        label="会话名称"
        placeholder="输入新的会话名称"
        defaultValue={workspace.renameTarget?.title ?? ''}
        maxLength={80}
        loading={workspace.renameMutation.isPending}
        onConfirm={(nextTitle) => {
          if (!workspace.renameTarget) return
          workspace.renameMutation.mutate({ id: workspace.renameTarget.id, title: nextTitle })
        }}
      />

      <ConfirmDialog
        open={Boolean(workspace.deleteSessionTarget)}
        onOpenChange={(open) => {
          if (!open) workspace.setDeleteSessionTarget(null)
        }}
        title="删除问答会话"
        description={`确认删除问答会话「${workspace.deleteSessionTarget?.title || '未命名问答'}」及其全部问答记录？此操作不可撤销。`}
        confirmText="确认删除"
        variant="destructive"
        loading={workspace.deleteSessionMutation.isPending}
        onConfirm={() => {
          if (!workspace.deleteSessionTarget) return
          workspace.deleteSessionMutation.mutate(workspace.deleteSessionTarget.id)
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
        open={workspace.deleteMessageId != null}
        onOpenChange={(open) => {
          if (!open) workspace.setDeleteMessageId(null)
        }}
        title="删除消息"
        description="确认删除此条问答消息？删除后将无法恢复。"
        confirmText="确认删除"
        variant="destructive"
        loading={workspace.deleteMessageMutation.isPending}
        onConfirm={workspace.handleConfirmDeleteMessage}
      />
    </div>
  )
}

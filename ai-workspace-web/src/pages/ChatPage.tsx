import { useQuery } from '@tanstack/react-query'
import { Brain, Globe, MessageSquareText } from 'lucide-react'
import { useState } from 'react'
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
import { Button, ConfirmDialog, InlineAlert, PromptDialog, Tooltip } from '@/components/ui'
import {
  ConversationComposer,
  ConversationHeader,
  MessageThread,
  SessionSidebar,
  type StarterPrompt,
  SystemPromptDialog,
  useConversationWorkspace,
} from '@/features/conversation'
import { cn } from '@/lib/cn'
import type { ChatSession, MemoryReference } from '@/types'
import { getErrorMessage } from '@/utils/format'

const CHAT_SESSIONS_KEY = ['chat', 'sessions'] as const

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
  const [webSearch, setWebSearch] = useState(false)
  const [useMemory, setUseMemory] = useState(false)
  const [lastMemories, setLastMemories] = useState<MemoryReference[]>([])

  const modelsQuery = useQuery({ queryKey: ['chat', 'models'], queryFn: listModels })
  const sessionsQuery = useQuery({ queryKey: CHAT_SESSIONS_KEY, queryFn: listSessions })

  const workspace = useConversationWorkspace<ChatSession>({
    sessions: sessionsQuery.data,
    sessionsQueryKey: CHAT_SESSIONS_KEY,
    defaultSessionTitle: '新对话',
    historyErrorFallback: '加载历史消息失败',
    sessionDeletedMessage: '会话已删除',
    promptSavedMessage: '会话系统提示词已保存',
    onWorkspaceReset: () => setLastMemories([]),
    listMessages,
    createSession,
    deleteSession,
    renameSession,
    updatePreferences: updateSessionPreferences,
    updatePrompt: updateSessionPrompt,
    deleteMessage: deleteChatMessage,
    streamTurn: ({ sessionId, content, signal, isActive, regenerateMessageId, callbacks }) =>
      sendMessageStream(
        sessionId,
        content,
        callbacks.onChunk,
        callbacks.onDone,
        callbacks.onError,
        signal,
        callbacks.onUsage,
        () => callbacks.onTitle(),
        {
          isActive,
          regenerateMessageId,
          webSearch,
          useMemory,
          onUsageRound: callbacks.onUsageRound,
          onStatus: callbacks.onStatus,
          onMemory: (mems) => {
            if (isActive()) setLastMemories(mems)
          },
          onMessageIds: (ids) => callbacks.onMessageIds(ids),
        },
      ),
  })

  return (
    <div className="flex h-full min-h-0 bg-canvas">
      <SessionSidebar
        sessions={workspace.sortedSessions}
        activeSessionId={workspace.activeSessionId}
        loading={sessionsQuery.isLoading}
        error={
          sessionsQuery.isError ? getErrorMessage(sessionsQuery.error, '加载会话列表失败') : null
        }
        onRetry={() => void sessionsQuery.refetch()}
        creating={workspace.createSessionMutation.isPending}
        newButtonLabel="新建对话"
        untitledLabel="未命名对话"
        emptyTitle="暂无对话记录"
        emptyDescription="点击上方按钮或在右侧输入问题即可开始新对话"
        drawerTitle="对话列表"
        drawerDescription="切换历史会话或管理置顶与收藏"
        desktopOpen={workspace.desktopSidebarOpen}
        mobileOpen={workspace.mobileSidebarOpen}
        onMobileOpenChange={workspace.setMobileSidebarOpen}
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
          title={workspace.activeSession?.title || '新对话'}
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
          streamingPlaceholder="思考中…"
          statusText={workspace.statusText}
          emptyIcon={<MessageSquareText className="h-5 w-5" aria-hidden="true" />}
          emptyTitle="开始新的 AI 对话"
          emptyDescription="支持流式输出、代码高亮、Mermaid 图表渲染、联网搜索与长期记忆"
          starterPrompts={CHAT_STARTER_PROMPTS}
          starterDisabled={workspace.loadingHistory || workspace.streaming}
          onSelectStarter={workspace.handleSelectStarter}
          onRegenerate={(idx) => void workspace.handleRegenerate(idx)}
          onDeleteMessage={(msgId) => workspace.setDeleteMessageId(msgId)}
          memories={lastMemories}
        />

        <ConversationComposer
          value={workspace.input}
          onChange={workspace.setInput}
          onSend={() => void workspace.handleSend()}
          onStop={workspace.handleStop}
          streaming={workspace.streaming}
          disabled={workspace.loadingHistory}
          placeholder="输入消息，Enter 发送，Shift+Enter 换行…"
          submitLabel="发送"
          textareaRef={workspace.composerRef}
        />
      </section>

      <SystemPromptDialog
        open={workspace.promptDialogOpen}
        onOpenChange={workspace.setPromptDialogOpen}
        title="会话系统提示词"
        description="为当前对话设定角色定位、输出格式或约束规则"
        placeholder="为当前会话设定角色或输出规范（留空则使用默认行为）…"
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
        title="重命名会话"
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
        title="删除会话"
        description={`确认删除会话「${workspace.deleteSessionTarget?.title || '未命名对话'}」及其全部消息记录？此操作不可撤销。`}
        confirmText="确认删除"
        variant="destructive"
        loading={workspace.deleteSessionMutation.isPending}
        onConfirm={() => {
          if (!workspace.deleteSessionTarget) return
          workspace.deleteSessionMutation.mutate(workspace.deleteSessionTarget.id)
        }}
      />

      <ConfirmDialog
        open={workspace.deleteMessageId != null}
        onOpenChange={(open) => {
          if (!open) workspace.setDeleteMessageId(null)
        }}
        title="删除消息"
        description="确认删除此条消息？删除后将无法在当前会话中恢复。"
        confirmText="确认删除"
        variant="destructive"
        loading={workspace.deleteMessageMutation.isPending}
        onConfirm={workspace.handleConfirmDeleteMessage}
      />
    </div>
  )
}

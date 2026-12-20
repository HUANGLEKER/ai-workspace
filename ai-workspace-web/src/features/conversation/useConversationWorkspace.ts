import { type QueryKey, useMutation, useQueryClient } from '@tanstack/react-query'
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { toast } from '@/components/ui'
import {
  bindTurnIds,
  createConversationRun,
  mergeUsage,
  regenerationTarget,
} from '@/composables/conversationRun'
import { sessionCurrent, userEpoch } from '@/stores/userScope'
import type { RagSource, TokenUsage } from '@/types'
import { getErrorMessage } from '@/utils/format'
import type { ConversationMessage, ConversationSessionItem } from './types'

export interface ConversationStreamCallbacks {
  onChunk: (chunk: string) => void
  onUsage: (usage: TokenUsage, round?: number) => void
  onUsageRound: (round: { round?: number; status?: string }) => void
  onStatus: (status: string) => void
  onTitle: () => void
  onSources: (sources: RagSource[]) => void
  onMessageIds: (
    ids: { userId: number; assistantId: number },
    extraAssistantFields?: Partial<ConversationMessage>,
  ) => void
  onDone: () => void
  onError: (err: string) => void
}

export interface ConversationStreamParams {
  sessionId: number
  content: string
  signal: AbortSignal
  isActive: () => boolean
  regenerateMessageId?: number
  boundModel?: string
  callbacks: ConversationStreamCallbacks
}

export interface UseConversationWorkspaceOptions<T extends ConversationSessionItem> {
  sessions: T[] | undefined
  sessionsQueryKey: QueryKey
  getSessionCacheKey?: (session: T) => QueryKey
  defaultSessionTitle: string
  historyErrorFallback: string
  sessionDeletedMessage: string
  promptSavedMessage: string
  initialAssistantFields?: Partial<ConversationMessage>
  canSelectSession?: (session: T) => boolean
  canSend?: (activeSession: T | undefined, activeSessionId: number | undefined) => boolean
  getContextKey?: () => unknown
  isCreatedSessionCurrent?: (created: T) => boolean
  onWorkspaceReset?: () => void
  onHistoryLoaded?: (messages: ConversationMessage[]) => void
  onMessageDeleted?: (messageId: number) => void
  listMessages: (sessionId: number) => Promise<ConversationMessage[]>
  createSession: (data: { title: string; modelName?: string }) => Promise<T>
  deleteSession: (id: number) => Promise<void>
  renameSession: (id: number, title: string) => Promise<void>
  updatePreferences: (
    id: number,
    preferences: { pinned: boolean; favorite: boolean },
  ) => Promise<void>
  updatePrompt: (id: number, systemPrompt: string) => Promise<void>
  deleteMessage: (sessionId: number, messageId: number) => Promise<void>
  streamTurn: (params: ConversationStreamParams) => Promise<void>
}

export function useConversationWorkspace<T extends ConversationSessionItem>(
  options: UseConversationWorkspaceOptions<T>,
) {
  const qc = useQueryClient()
  const optionsRef = useRef(options)
  optionsRef.current = options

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

  const [promptDialogOpen, setPromptDialogOpen] = useState(false)
  const [promptDraft, setPromptDraft] = useState('')
  const [renameTarget, setRenameTarget] = useState<T | null>(null)
  const [deleteSessionTarget, setDeleteSessionTarget] = useState<T | null>(null)
  const [deleteMessageId, setDeleteMessageId] = useState<number | null>(null)

  const activeSessionRef = useRef<number | undefined>(activeSessionId)
  activeSessionRef.current = activeSessionId
  const historyReqRef = useRef(0)
  const creation = useRef(0)
  const creatingOnSendRef = useRef<number | null>(null)
  const invalidateCreation = useCallback(() => {
    creation.current++
    creatingOnSendRef.current = null
  }, [])

  function beginCreation() {
    invalidateCreation()
    const id = creation.current
    const epoch = userEpoch()
    const context = options.getContextKey?.()
    return {
      id,
      current: () =>
        creation.current === id &&
        sessionCurrent(epoch) &&
        optionsRef.current.getContextKey?.() === context,
    }
  }
  const runRef = useRef<ReturnType<typeof createConversationRun> | null>(null)
  const composerRef = useRef<HTMLTextAreaElement>(null)

  if (!runRef.current) {
    runRef.current = createConversationRun(() => activeSessionRef.current)
  }

  useLayoutEffect(() => {
    return () => {
      invalidateCreation()
      runRef.current?.dispose()
    }
  }, [invalidateCreation])

  const sortedSessions = useMemo(() => {
    const list = [...(options.sessions ?? [])]
    return list.sort((a, b) => Number(b.pinned) - Number(a.pinned))
  }, [options.sessions])

  const activeSession = useMemo(
    () => sortedSessions.find((s) => s.id === activeSessionId),
    [sortedSessions, activeSessionId],
  )

  function resetWorkspace(next?: { sessionId?: number }) {
    invalidateCreation()
    runRef.current?.invalidate()
    historyReqRef.current += 1
    setLoadingHistory(false)
    setHistoryError(null)
    setStreaming(false)
    setStatusText('')
    setActiveSessionId(next?.sessionId)
    activeSessionRef.current = next?.sessionId
    setMessages([])
    optionsRef.current.onWorkspaceReset?.()
  }

  async function loadSessionMessages(sessionId: number) {
    const reqId = ++historyReqRef.current
    const expectedContext = optionsRef.current.getContextKey?.()
    setLoadingHistory(true)
    setHistoryError(null)
    try {
      const list = await optionsRef.current.listMessages(sessionId)
      const contextMatches =
        !optionsRef.current.getContextKey || optionsRef.current.getContextKey() === expectedContext
      if (
        reqId === historyReqRef.current &&
        activeSessionRef.current === sessionId &&
        contextMatches
      ) {
        setMessages(list)
        optionsRef.current.onHistoryLoaded?.(list)
      }
    } catch (err) {
      if (reqId === historyReqRef.current && activeSessionRef.current === sessionId) {
        setHistoryError(getErrorMessage(err, optionsRef.current.historyErrorFallback))
      }
    } finally {
      if (reqId === historyReqRef.current) setLoadingHistory(false)
    }
  }

  async function selectSession(session: T) {
    if (optionsRef.current.canSelectSession && !optionsRef.current.canSelectSession(session)) {
      return
    }
    if (session.id === activeSessionId) return
    invalidateCreation()
    runRef.current?.invalidate()
    setStreaming(false)
    setStatusText('')
    setActiveSessionId(session.id)
    activeSessionRef.current = session.id
    setMessages([])
    optionsRef.current.onWorkspaceReset?.()
    await loadSessionMessages(session.id)
  }

  function upsertSessionCache(created: T) {
    const cacheKey = optionsRef.current.getSessionCacheKey
      ? optionsRef.current.getSessionCacheKey(created)
      : optionsRef.current.sessionsQueryKey
    qc.setQueryData<T[]>(cacheKey, (prev) => [
      created,
      ...(prev ?? []).filter((s) => s.id !== created.id),
    ])
    void qc.invalidateQueries({ queryKey: cacheKey })
  }

  const manualCreation = useMutation({
    mutationFn: ({ create }: { create: () => Promise<T>; current: () => boolean }) => create(),
    onSuccess: (created, request) => {
      if (!request.current() || optionsRef.current.isCreatedSessionCurrent?.(created) === false)
        return
      upsertSessionCache(created)
      resetWorkspace({ sessionId: created.id })
    },
  })

  const deleteSessionMutation = useMutation({
    mutationFn: (id: number) => optionsRef.current.deleteSession(id),
    onSuccess: (_, deletedId) => {
      if (activeSessionRef.current === deletedId) {
        resetWorkspace()
      }
      setDeleteSessionTarget(null)
      toast.success(optionsRef.current.sessionDeletedMessage)
      void qc.invalidateQueries({ queryKey: optionsRef.current.sessionsQueryKey })
    },
  })

  const renameMutation = useMutation({
    mutationFn: ({ id, title }: { id: number; title: string }) =>
      optionsRef.current.renameSession(id, title),
    onSuccess: () => {
      setRenameTarget(null)
      toast.success('会话名称已更新')
      void qc.invalidateQueries({ queryKey: optionsRef.current.sessionsQueryKey })
    },
  })

  const prefMutation = useMutation({
    mutationFn: ({ id, pinned, favorite }: { id: number; pinned: boolean; favorite: boolean }) =>
      optionsRef.current.updatePreferences(id, { pinned, favorite }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: optionsRef.current.sessionsQueryKey }),
  })

  const promptMutation = useMutation({
    mutationFn: () => optionsRef.current.updatePrompt(activeSessionId!, promptDraft),
    onSuccess: () => {
      setPromptDialogOpen(false)
      toast.success(optionsRef.current.promptSavedMessage)
      void qc.invalidateQueries({ queryKey: optionsRef.current.sessionsQueryKey })
    },
  })

  const deleteMessageMutation = useMutation({
    mutationFn: ({ sessionId, messageId }: { sessionId: number; messageId: number }) =>
      optionsRef.current.deleteMessage(sessionId, messageId),
    onSuccess: (_, { sessionId, messageId }) => {
      if (activeSessionRef.current === sessionId) {
        setMessages((prev) => prev.filter((m) => m.id !== messageId))
        optionsRef.current.onMessageDeleted?.(messageId)
      }
      setDeleteMessageId(null)
      toast.success('消息已删除')
    },
  })

  async function runTurn(
    sessionId: number,
    content: string,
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
      content,
    }
    const assistantMsg: ConversationMessage = {
      role: 'assistant',
      content: '',
      usage: null,
      ...optionsRef.current.initialAssistantFields,
    }

    setMessages((prev) =>
      opts?.userMsgOverride ? [...prev, assistantMsg] : [...prev, userMsg, assistantMsg],
    )

    let accUsage: TokenUsage | null = null
    const openRounds = new Set<number>()
    let unnamedOpenRounds = 0
    let receivedMessageIds = false
    const isRegen = opts?.regenerateMessageId != null && opts.regenerateMessageId > 0
    const hasOpenRound = () => openRounds.size > 0 || unnamedOpenRounds > 0
    const clearIncompleteUsage = () => {
      if (!hasOpenRound()) return
      setMessages((prev) => {
        const next = [...prev]
        const last = next[next.length - 1]
        if (last && last.role === 'assistant') {
          next[next.length - 1] = { ...last, usage: null }
        }
        return next
      })
    }

    await options.streamTurn({
      sessionId,
      content,
      signal: turn.signal,
      isActive: turn.active,
      regenerateMessageId: opts?.regenerateMessageId,
      boundModel: opts?.boundModel,
      callbacks: {
        onChunk: (chunk) => {
          if (!turn.active()) return
          setMessages((prev) => {
            const next = [...prev]
            const last = next[next.length - 1]
            if (last && last.role === 'assistant') {
              next[next.length - 1] = { ...last, content: last.content + chunk }
            }
            return next
          })
        },
        onUsageRound: (roundInfo) => {
          if (!turn.active()) return
          if (roundInfo.status && roundInfo.status !== 'started') return
          if (
            typeof roundInfo.round === 'number' &&
            Number.isInteger(roundInfo.round) &&
            roundInfo.round > 0
          ) {
            openRounds.add(roundInfo.round)
          } else {
            unnamedOpenRounds += 1
          }
          setMessages((prev) => {
            const next = [...prev]
            const last = next[next.length - 1]
            if (last && last.role === 'assistant') {
              next[next.length - 1] = { ...last, usage: null }
            }
            return next
          })
        },
        onUsage: (usage, round) => {
          if (!turn.active()) return
          if (typeof round === 'number' && Number.isInteger(round) && round > 0) {
            openRounds.delete(round)
          } else if (unnamedOpenRounds > 0) {
            unnamedOpenRounds -= 1
          }
          accUsage = mergeUsage(accUsage, usage)
          const snapshot = hasOpenRound() ? null : accUsage
          setMessages((prev) => {
            const next = [...prev]
            const last = next[next.length - 1]
            if (last && last.role === 'assistant') {
              next[next.length - 1] = { ...last, usage: snapshot }
            }
            return next
          })
        },
        onStatus: (status) => {
          if (turn.active()) setStatusText(status)
        },
        onTitle: () => {
          if (turn.active()) {
            void qc.invalidateQueries({ queryKey: optionsRef.current.sessionsQueryKey })
          }
        },
        onSources: (sources) => {
          if (!turn.active()) return
          setMessages((prev) => {
            const next = [...prev]
            const lastIdx = next.length - 1
            const last = next[lastIdx]
            if (last && last.role === 'assistant') {
              next[lastIdx] = { ...last, sources }
            }
            return next
          })
        },
        onMessageIds: (ids, extraAssistantFields) => {
          if (!turn.active()) return
          receivedMessageIds = true
          setMessages((prev) => {
            const draft = [...prev]
            const bound = bindTurnIds(draft, userMsg, ids)
            if (!bound) return prev
            const last = prev[prev.length - 1]
            const updatedAssistant: ConversationMessage = {
              ...(last?.role === 'assistant' ? last : assistantMsg),
              ...extraAssistantFields,
              id: bound.id,
              replyToMessageId: bound.replyToMessageId,
            }
            return [...draft, updatedAssistant]
          })
        },
        onDone: () => {
          if (!turn.active()) return
          clearIncompleteUsage()
          setStreaming(false)
          setStatusText('')
          if (isRegen && !receivedMessageIds && activeSessionRef.current === sessionId) {
            void loadSessionMessages(sessionId)
          }
        },
        onError: (err) => {
          if (!turn.active()) return
          clearIncompleteUsage()
          setStreaming(false)
          setStatusText('')
          toast.error(err)
          if (isRegen && !receivedMessageIds && activeSessionRef.current === sessionId) {
            void loadSessionMessages(sessionId)
          }
        },
      },
    })
  }

  async function handleSend() {
    const text = input.trim()
    if (!text || streaming || loadingHistory || creatingOnSendRef.current) return
    if (optionsRef.current.canSend && !optionsRef.current.canSend(activeSession, activeSessionId)) {
      return
    }
    setInput('')
    let sid = activeSessionId
    let boundModel: string | undefined = activeSession?.modelName
    if (!sid) {
      const request = beginCreation()
      creatingOnSendRef.current = request.id
      try {
        const created = await optionsRef.current.createSession({
          title: text.slice(0, 24),
          modelName: newSessionModel || undefined,
        })
        if (!request.current() || optionsRef.current.isCreatedSessionCurrent?.(created) === false)
          return
        upsertSessionCache(created)
        sid = created.id
        boundModel = created.modelName || newSessionModel || undefined
        activeSessionRef.current = sid
        setActiveSessionId(sid)
      } catch {
        // Axios interceptor already displays a single localized error toast.
        if (!request.current()) return
        setInput((cur) => (cur ? cur : text))
        return
      } finally {
        if (creatingOnSendRef.current === request.id) creatingOnSendRef.current = null
      }
    }
    await runTurn(sid, text, { boundModel })
  }

  async function handleRegenerate(index: number) {
    if (!activeSessionId || streaming || loadingHistory) return
    if (optionsRef.current.canSend && !optionsRef.current.canSend(activeSession, activeSessionId)) {
      return
    }
    const target = regenerationTarget(messages, index)
    if (!target) return
    await runTurn(activeSessionId, target.user.content, {
      regenerateMessageId: target.assistantId,
      userMsgOverride: target.user,
      boundModel: activeSession?.modelName,
    })
  }

  function handleConfirmDeleteMessage() {
    if (
      !activeSessionId ||
      deleteMessageId == null ||
      streaming ||
      deleteMessageMutation.isPending
    ) {
      return
    }
    deleteMessageMutation.mutate({ sessionId: activeSessionId, messageId: deleteMessageId })
  }

  function handleSelectStarter(prompt: string) {
    setInput(prompt)
    composerRef.current?.focus()
  }

  function handleStop() {
    runRef.current?.stop()
  }

  function openSystemPrompt() {
    setPromptDraft(activeSession?.systemPrompt ?? '')
    setPromptDialogOpen(true)
  }

  return {
    activeSessionId,
    activeSession,
    sortedSessions,
    newSessionModel,
    setNewSessionModel,
    messages,
    setMessages,
    loadingHistory,
    historyError,
    input,
    setInput,
    streaming,
    statusText,
    desktopSidebarOpen,
    setDesktopSidebarOpen,
    mobileSidebarOpen,
    setMobileSidebarOpen,
    promptDialogOpen,
    setPromptDialogOpen,
    promptDraft,
    setPromptDraft,
    renameTarget,
    setRenameTarget,
    deleteSessionTarget,
    setDeleteSessionTarget,
    deleteMessageId,
    setDeleteMessageId,
    composerRef,
    createSessionMutation: {
      isPending: manualCreation.isPending,
      mutate: () =>
        manualCreation.mutate({
          current: beginCreation().current,
          create: () =>
            options.createSession({
              title: options.defaultSessionTitle,
              modelName: newSessionModel || undefined,
            }),
        }),
    },
    deleteSessionMutation,
    renameMutation,
    prefMutation,
    promptMutation,
    deleteMessageMutation,
    resetWorkspace,
    loadSessionMessages,
    selectSession,
    handleSend,
    handleRegenerate,
    handleConfirmDeleteMessage,
    handleSelectStarter,
    handleStop,
    openSystemPrompt,
  }
}

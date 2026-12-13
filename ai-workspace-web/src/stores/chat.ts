/**
 * Chat 数据状态 Store（P1-4）
 *
 * 持有会话列表 / 当前会话 / 消息数组 / 模型列表等「数据状态」与其 CRUD 动作，
 * 供 chat 页及后续多窗口、会话引用等场景复用。
 *
 * 边界约定：流式管线（streaming/caret/AbortController）、Thinking 阶段、
 * Artifact 面板、重命名输入框等「UI/交互状态」不进 Store，留在视图组件——
 * 它们与组件生命周期强绑定，跨组件共享反而引入悬挂引用。
 * toast 等用户反馈也由调用方处理，Store 只负责数据与乐观更新/回滚。
 */
import { defineStore } from 'pinia'
import { ref, computed, onScopeDispose } from 'vue'
import { onUserReset, userEpoch } from './userScope'
import { recoveredHistory, type RewindRecovery } from '@/composables/conversationRun'
import type { ChatSession, ChatMessage, ChatModel } from '@/types'
import {
  listModels,
  listSessions,
  createSession as apiCreateSession,
  renameSession as apiRenameSession,
  updateSessionPreferences as apiUpdateSessionPreferences,
  deleteSession as apiDeleteSession,
  listMessages
} from '@/api/chat'

export const useChatStore = defineStore('chat', () => {
  const sessions = ref<ChatSession[]>([])
  const sessionsLoading = ref(false)
  const messagesLoading = ref(false)
  const currentSession = ref<ChatSession | null>(null)
  const messages = ref<ChatMessage[]>([])
  const models = ref<ChatModel[]>([])
  const selectedModel = ref('')

  let historyVersion = 0, sessionsVersion = 0
  const unregister = onUserReset(() => {
    historyVersion++; sessionsVersion++
    sessions.value = []; messages.value = []; currentSession.value = null
    models.value = []; selectedModel.value = ''; sessionsLoading.value = false; messagesLoading.value = false

  })
  onScopeDispose(unregister)

  const modelOptions = computed(() => models.value.map((m) => ({ label: m.modelName, value: m.modelName })))

  async function loadModels() {
    const epoch = userEpoch()
    try {
      const result = await listModels()
      if (epoch !== userEpoch()) return
      models.value = result
      if (models.value.length && !selectedModel.value) {
        selectedModel.value = models.value[0].modelName
      }
    } catch {
      if (epoch === userEpoch()) models.value = []
    }
  }

  async function loadSessions() {
    const version = ++sessionsVersion, epoch = userEpoch()
    const active = () => version === sessionsVersion && epoch === userEpoch()
    sessionsLoading.value = true
    try {
      const result = await listSessions()
      if (active()) sessions.value = result
    } catch {
      if (active()) sessions.value = []
    } finally {
      if (active()) sessionsLoading.value = false
    }
  }

  /** 切换当前会话并加载其消息历史 */
  async function selectSession(session: ChatSession, recovery?: RewindRecovery) {
    const version = ++historyVersion, epoch = userEpoch()
    const active = () => version === historyVersion && epoch === userEpoch() && currentSession.value?.id === session.id
    currentSession.value = session
    messagesLoading.value = true
    if (!recovery) messages.value = []
    try {
      const result = await listMessages(session.id)
      if (active()) messages.value = recoveredHistory(result, recovery)
    } catch {
      if (active()) messages.value = recoveredHistory(messages.value, recovery)
    } finally {
      if (active()) messagesLoading.value = false
    }
  }

  /** 新建会话（绑定当前选中模型）并置为当前会话；失败时抛出由调用方提示 */
  async function createSession(): Promise<ChatSession> {
    const epoch = userEpoch()
    const session = await apiCreateSession({ title: '新对话', modelName: selectedModel.value })
    if (epoch !== userEpoch()) throw new Error('会话上下文已变更')
    sessions.value.unshift(session)
    return session
  }

  /** 重命名（乐观更新，失败回滚并抛出） */
  async function renameSessionTitle(session: ChatSession, title: string) {
    const prev = session.title
    setSessionTitle(session.id, title)
    try {
      await apiRenameSession(session.id, title)
    } catch (e) {
      setSessionTitle(session.id, prev)
      throw e
    }
  }

  /** 删除会话；若删除的是当前会话则同时清空消息区 */
  async function removeSession(id: number) {
    const epoch = userEpoch()
    await apiDeleteSession(id)
    if (epoch !== userEpoch()) return
    sessions.value = sessions.value.filter((s) => s.id !== id)
    if (currentSession.value?.id === id) {
      historyVersion++
      currentSession.value = null
      messages.value = []
    }
  }

  async function setSessionPreferences(session: ChatSession, preferences: { pinned: boolean; favorite: boolean }) {
    const previous = { pinned: session.pinned, favorite: session.favorite }
    Object.assign(session, preferences)
    try { await apiUpdateSessionPreferences(session.id, preferences) } catch (error) { Object.assign(session, previous); throw error }
  }

  /** 同步更新列表项与当前会话的标题（重命名/后端自动起名共用） */
  function setSessionTitle(id: number, title: string) {
    const s = sessions.value.find((x) => x.id === id)
    if (s) s.title = title
    if (currentSession.value?.id === id) currentSession.value.title = title
  }

  function pushMessage(msg: ChatMessage) {
    messages.value.push(msg)
  }

  function clearMessages() {
    historyVersion++
    messages.value = []
  }

  return {
    sessions,
    sessionsLoading,
    messagesLoading,
    currentSession,
    messages,
    models,
    selectedModel,
    modelOptions,
    loadModels,
    loadSessions,
    selectSession,
    createSession,
    renameSessionTitle,
    setSessionPreferences,
    removeSession,
    setSessionTitle,
    pushMessage,
    clearMessages
  }
})

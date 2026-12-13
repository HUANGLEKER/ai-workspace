/**
 * 知识库问答数据状态 Store
 *
 * 与 chat store 同构：持有知识库列表 / 模型列表 / 问答会话列表 / 当前会话 /
 * 消息数组等「数据状态」与其 CRUD 动作。问答会话独立于 chat 会话（rag_session 表），
 * 额外绑定一个知识库——会话列表按当前选中知识库过滤。
 *
 * 边界约定同 chat store：流式管线 / Thinking / Artifact 等 UI 交互状态留在视图组件，
 * Store 只负责数据与乐观更新/回滚。
 */
import { defineStore } from 'pinia'
import { ref, computed, onScopeDispose } from 'vue'
import { onUserReset, userEpoch } from './userScope'
import { recoveredHistory, type RewindRecovery } from '@/composables/conversationRun'
import type { RagSession, ChatMessage, ChatModel, KnowledgeBase } from '@/types'
import { listModels } from '@/api/chat'
import {
  listKnowledgeBases,
  listRagSessions,
  createRagSession as apiCreateSession,
  renameRagSession as apiRenameSession,
  updateRagSessionPreferences as apiUpdateSessionPreferences,
  deleteRagSession as apiDeleteSession,
  listRagMessages
} from '@/api/kb'

export const useRagStore = defineStore('rag', () => {
  const knowledgeBases = ref<KnowledgeBase[]>([])
  const selectedKbId = ref<number>()

  const models = ref<ChatModel[]>([])
  const selectedModel = ref('')

  const sessions = ref<RagSession[]>([])
  const sessionsLoading = ref(false)
  const messagesLoading = ref(false)
  const currentSession = ref<RagSession | null>(null)
  const messages = ref<ChatMessage[]>([])

  const kbOptions = computed(() => knowledgeBases.value.map((kb) => ({ label: kb.kbName, value: kb.id })))
  const selectedKbName = computed(() => knowledgeBases.value.find((kb) => kb.id === selectedKbId.value)?.kbName ?? '')
  let historyVersion = 0, sessionsVersion = 0
  const unregister = onUserReset(() => {
    historyVersion++; sessionsVersion++
    sessions.value = []; messages.value = []; currentSession.value = null
    models.value = []; selectedModel.value = ''; sessionsLoading.value = false; messagesLoading.value = false
    knowledgeBases.value = []; selectedKbId.value = undefined
  })
  onScopeDispose(unregister)

  const modelOptions = computed(() => models.value.map((m) => ({ label: m.modelName, value: m.modelName })))

  async function loadKbs() {
    const epoch = userEpoch()
    try {
      const result = await listKnowledgeBases()
      if (epoch !== userEpoch()) return
      knowledgeBases.value = result
    } catch {
      if (epoch === userEpoch()) knowledgeBases.value = []
    }
  }

  async function loadModels() {
    const epoch = userEpoch()
    try {
      const result = await listModels()
      if (epoch !== userEpoch()) return
      models.value = result
      if (models.value.length && !selectedModel.value) selectedModel.value = models.value[0].modelName
    } catch {
      if (epoch === userEpoch()) models.value = []
    }
  }

  /** 加载当前知识库下的问答会话列表 */
  async function loadSessions() {
    const version = ++sessionsVersion, epoch = userEpoch(), kbId = selectedKbId.value
    const active = () => version === sessionsVersion && epoch === userEpoch() && selectedKbId.value === kbId
    if (!kbId) {
      sessionsLoading.value = false
      sessions.value = []
      return
    }
    sessionsLoading.value = true
    try {
      const result = await listRagSessions(kbId)
      if (active()) sessions.value = result.filter(s => s.kbId === kbId)
    } catch {
      if (active()) sessions.value = []
    } finally {
      if (active()) sessionsLoading.value = false
    }
  }

  /** 切换知识库：重载会话并清空当前会话/消息 */
  async function selectKb(kbId: number | undefined) {
    historyVersion++
    messagesLoading.value = false
    selectedKbId.value = kbId
    sessions.value = []
    currentSession.value = null
    messages.value = []
    await loadSessions()
  }

  /** 切换当前会话并加载其消息历史 */
  async function selectSession(session: RagSession, recovery?: RewindRecovery) {
    if (!selectedKbId.value || session.kbId !== selectedKbId.value) return
    const version = ++historyVersion, epoch = userEpoch()
    const active = () => version === historyVersion && epoch === userEpoch() &&
      currentSession.value?.id === session.id && selectedKbId.value === session.kbId
    currentSession.value = session
    messagesLoading.value = true
    if (!recovery) messages.value = []
    try {
      const result = await listRagMessages(session.id)
      if (active()) messages.value = recoveredHistory(result, recovery)
    } catch {
      if (active()) messages.value = recoveredHistory(messages.value, recovery)
    } finally {
      if (active()) messagesLoading.value = false
    }
  }

  /** 新建会话（绑定当前知识库与选中模型）并置为当前会话 */
  async function createSession(): Promise<RagSession> {
    const epoch = userEpoch()
    const kbId = selectedKbId.value
    if (!selectedKbId.value) throw new Error('未选择知识库')
    const session = await apiCreateSession({
      kbId: selectedKbId.value,
      title: '新问答',
      modelName: selectedModel.value
    })
    if (epoch !== userEpoch() || kbId !== selectedKbId.value || session.kbId !== kbId) throw new Error('会话上下文已变更')
    sessions.value.unshift(session)
    return session
  }

  /** 重命名（乐观更新，失败回滚并抛出） */
  async function renameSessionTitle(session: RagSession, title: string) {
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

  async function setSessionPreferences(session: RagSession, preferences: { pinned: boolean; favorite: boolean }) {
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

  function clearMessages() {
    historyVersion++
    messages.value = []
  }

  return {
    knowledgeBases,
    selectedKbId,
    models,
    selectedModel,
    sessions,
    sessionsLoading,
    messagesLoading,
    currentSession,
    messages,
    kbOptions,
    selectedKbName,
    modelOptions,
    loadKbs,
    loadModels,
    loadSessions,
    selectKb,
    selectSession,
    createSession,
    renameSessionTitle,
    setSessionPreferences,
    removeSession,
    setSessionTitle,
    clearMessages
  }
})

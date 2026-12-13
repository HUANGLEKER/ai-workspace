<template>
  <AIWorkspaceLayout :context-open="inspectorSnapshot.open" :context-pinned="inspectorSnapshot.pinned" :context-title="inspectorTitle" @context-close="closeInspector" @context-pin="inspector.pin">
    <template #sidebar>
      <ConversationSidebar :sessions="sessions" :current-id="currentSession?.id ?? null" @select="selectSession" @rename="onRename" @delete="handleDeleteSession" @preferences="updatePreferences">
        <template #top><AppSelect
        :model-value="selectedKbId"
        :options="kbOptions"
        numeric
        placeholder="选择知识库"
        class="!w-full"
        @update:model-value="onKbChange"
      /><label class="my-2 block text-xs text-ink-muted">新会话模型<AppSelect v-model="selectedModel" :options="modelOptions" /></label><AppButton variant="primary" :icon="Plus" block :disabled="!selectedKbId || sessionsLoading" @click="handleCreateSession">新建问答</AppButton></template>
      </ConversationSidebar>
    </template>
    <template #workspace><div class="flex h-full flex-col"><WelcomeWorkspace v-if="!selectedKbId || !currentSession" @prompt="handleWelcomePrompt" />
    <template v-else><ConversationHeader :title="currentSession.title" :scope-label="selectedKbName" :model="currentSession.modelName" :web-search="webSearch" :use-memory="useMemory" show-retrieval :show-citation="inspectorSources.length > 0" :show-artifact="!!artifact.active.value" :show-memory="memoryRefs.length > 0" @open-retrieval="inspector.open('retrieval')" @open-citation="inspector.open('citation')" @open-artifact="inspector.open('artifact')" @open-memory="inspector.open('memory')" @share="shareConversation" @export="exportConversation" />
      <ConversationMessages
        ref="messagesRef"
        :messages="messages"
        :streaming="streaming"
        :caret-fading="caretFading"
        :no-animate-idx="noAnimateIdx"
        :stream-display="streamDisplay"
        :thinking="thinkingState.thinking.value"
        :phases="thinkingState.phases.value"
        :in-progress="thinkingState.inProgress.value"
        :live-sources="liveSources"
        :display-usage="displayUsage"
        :usage-estimating="usageEstimating"
        :artifact="artifact"
        @copy="copyMessage"
        @regenerate="regenerateMessage"
        @delete="deleteMessage"
        @open-artifact="inspector.open('artifact')"
      >
        <template #composer>
          <UnifiedComposer
            :busy="messagesLoading"
            v-model="inputText"
            :selected-model="currentSession.modelName"
            :model-locked="true"
            v-model:web-search="webSearch"
            v-model:use-memory="useMemory"
            :streaming="streaming"
            :model-options="modelOptions"
            placeholder="输入你的问题，回答将引用文档内容..."
            :picker-open="pickerOpen"
            :picker-query="pickerQuery"
            @send="handleSend"
            @stop="handleStop"
            @prompt-use="handlePromptUse"
          />
        </template>
      </ConversationMessages></template></div></template>
    <template #context>
      <ArtifactPanel v-if="inspectorSnapshot.kind === 'artifact'" :artifacts="artifact.artifacts.value" :active-id="artifact.activeId.value" :active="artifact.active.value" :fullscreen="artifact.fullscreen.value" :versions="artifact.versions.value" @select="artifact.select" @close="closeArtifactInspector" @toggle-fullscreen="artifact.fullscreen.value = !artifact.fullscreen.value" />
      <MemoryReferencePanel v-else-if="inspectorSnapshot.kind === 'memory'" :memories="memoryRefs" />
      <CitationPanel v-else-if="inspectorSnapshot.kind === 'citation'" :sources="inspectorSources" />
      <div v-else-if="inspectorSnapshot.kind === 'retrieval'" class="space-y-4 text-sm"><div><div class="text-xs text-ink-muted">知识空间</div><div class="mt-1 font-medium text-ink">{{ selectedKbName }}</div></div><div><div class="text-xs text-ink-muted">检索设置</div><dl class="mt-2 space-y-2"><div class="flex justify-between"><dt>模型</dt><dd>{{ currentSession?.modelName || '默认模型' }}</dd></div><div class="flex justify-between"><dt>联网检索</dt><dd>{{ webSearch ? '开启' : '关闭' }}</dd></div><div class="flex justify-between"><dt>长期记忆</dt><dd>{{ useMemory ? '开启' : '关闭' }}</dd></div></dl></div></div>
    </template>
  </AIWorkspaceLayout>
</template>

<script setup lang="ts">
import { createConversationRun, regenerationTarget, bindTurnIds } from '@/composables/conversationRun'
import { deleteRagMessage as deletePersistedMessage } from '@/api/kb'
/**
 * 知识库问答页（RAG）
 *
 * 与 AI 对话页对齐的完整能力：会话历史持久化（左侧会话列表 + 多轮上下文）、
 * 流式输出、Markdown/代码实时渲染、Thinking 阶段、Artifact 分屏、Token 用量、
 * 消息复制/重新生成/删除。RAG 特有：每条回答附带可折叠的引用来源卡片（命中高亮）。
 *
 * 布局骨架（会话侧栏 / 消息流 / 输入区）与 Chat 页共用 Conversation* 组件，
 * 本组件保留 RAG 专属的数据 store、知识库选择、流式管线与交互状态。
 */
import { ref, computed, onMounted, onBeforeUnmount } from 'vue'
import { Plus } from 'lucide-vue-next'
import { storeToRefs } from 'pinia'
import type { RagSession, ChatMessage, RagSource, TokenUsage } from '@/types'
import { ragChatStream, clearRagMessages, updateRagSessionPrompt } from '@/api/kb'
import { extractMemory, type MemoryReference } from '@/api/memory'
import MemoryReferencePanel from '@/components/chat/MemoryReferencePanel.vue'
import ArtifactPanel from '@/components/chat/ArtifactPanel.vue'
import CitationPanel from '@/components/chat/CitationPanel.vue'
import { createInspectorState, openWelcomePrompt, resetConversationContext, selectInspectorSources, shouldResetDeletedSession } from '@/components/chat/workspace'
import { useRagStore } from '@/stores/rag'
import { AppButton, AppSelect, toast, confirm } from '@/components/ui'
import AIWorkspaceLayout from '@/components/chat/AIWorkspaceLayout.vue'
import ConversationSidebar from '@/components/chat/ConversationSidebar.vue'
import ConversationHeader from '@/components/chat/ConversationHeader.vue'
import WelcomeWorkspace from '@/components/chat/WelcomeWorkspace.vue'
import ConversationMessages from '@/components/chat/ConversationMessages.vue'
import UnifiedComposer from '@/components/chat/UnifiedComposer.vue'
import { useStreamingMarkdown } from '@/composables/useStreamingMarkdown'
import { useThinkingPhases } from '@/composables/useThinkingPhases'
import { useArtifactPanel } from '@/composables/useArtifactPanel'

const ragStore = useRagStore()
const { sessions, sessionsLoading, messagesLoading, currentSession, messages, selectedModel, modelOptions, selectedKbId, kbOptions, selectedKbName } =
  storeToRefs(ragStore)
const inputText = ref('')
const streaming = ref(false)
const webSearch = ref(false)
const useMemory = ref(false)
const memoryRefs = ref<MemoryReference[]>([])
const caretFading = ref(false)
const noAnimateIdx = ref(-1)

// 当前流式轮次已下发的引用来源（先于 token 到达），挂在 live 气泡下方
const liveSources = ref<RagSource[]>([])

const messagesRef = ref<InstanceType<typeof ConversationMessages> | null>(null)
const thinkingState = useThinkingPhases()
const artifact = useArtifactPanel()
const inspector = createInspectorState()
const inspectorSnapshot = inspector.snapshot
const inspectorSources = computed(() => selectInspectorSources(liveSources.value, messages.value))
const inspectorTitle = computed(() => ({ citation: '引用来源', artifact: '内容产物', memory: '记忆摘要', retrieval: '检索上下文' }[inspectorSnapshot.value.kind ?? 'retrieval']))
function closeInspector() { if (inspectorSnapshot.value.kind === 'artifact') artifact.close(); inspector.close() }
function closeArtifactInspector() { artifact.close(); inspector.close() }
function resetContext() { resetConversationContext({ clearMemory: () => { memoryRefs.value = [] }, clearSources: () => { liveSources.value = [] }, resetArtifact: artifact.reset, resetInspector: inspector.reset }) }

const usage = ref<TokenUsage | null>(null)
const { text: streamText, display: streamDisplay, append: appendStream, flush: flushStream, reset: resetStream } =
  useStreamingMarkdown((t) => artifact.sync(t))
const conversationRun = createConversationRun(() => currentSession.value?.id)
let assistantBinding: ReturnType<typeof bindTurnIds>
let streamActive = () => false
let fadeTimer: ReturnType<typeof setTimeout> | null = null
const CARET_FADE_MS = 300

function scrollToBottom(force = true) {
  return messagesRef.value?.scrollToBottom(force)
}
function scheduleScroll() {
  messagesRef.value?.scheduleScroll()
}

function finalizeStream(finalText: string, regenerateMessageId?: number) {
  const active = streamActive, binding = assistantBinding
  const turnSources = liveSources.value
  if (regenerateMessageId && !binding && currentSession.value) {
    // 即使没有收到 message_ids，服务端也可能已完成回退。
    void ragStore.selectSession(currentSession.value, {
      targetId: regenerateMessageId,
      partial: finalText ? { role: 'assistant', content: finalText, sources: turnSources.length ? turnSources : undefined } : undefined
    }).then(() => { if (active()) scrollToBottom() })
    cancelFade()
    return
  }
  if (!finalText) {
    caretFading.value = false
    resetStream()
    thinkingState.reset()
    liveSources.value = []
    return
  }
  caretFading.value = true
  fadeTimer = setTimeout(() => {
    fadeTimer = null
    if (!active()) return
    noAnimateIdx.value = messages.value.length
    messages.value.push({ ...binding, role: 'assistant', content: finalText, sources: turnSources.length ? turnSources : undefined })
    caretFading.value = false
    resetStream()
    thinkingState.reset()
    liveSources.value = []
    scrollToBottom()
  }, CARET_FADE_MS)
}

function cancelFade() {
  if (fadeTimer) {
    clearTimeout(fadeTimer)
    fadeTimer = null
  }
  caretFading.value = false
  resetStream()
  thinkingState.reset()
  liveSources.value = []
  usage.value = null
}

const displayUsage = computed<TokenUsage | null>(() => {
  if (usage.value) return usage.value
  if (streaming.value) {
    return { promptTokens: 0, completionTokens: Math.ceil(streamText.value.length / 4), totalTokens: 0 }
  }
  return null
})
const usageEstimating = computed(() => !usage.value && streaming.value)
const memoryRefsTitle = computed(() => memoryRefs.value.map((item) => item.title || item.content).join('\n\n'))
void memoryRefsTitle

onMounted(async () => {
  await Promise.all([ragStore.loadModels(), ragStore.loadKbs()])
  const params = new URLSearchParams(window.location.search)
  const kbId = Number(params.get('kb'))
  const sessionId = Number(params.get('session'))
  if (kbId) {
    await ragStore.selectKb(kbId)
    const sharedSession = sessions.value.find((session) => session.id === sessionId)
    if (sharedSession) await selectSession(sharedSession)
  }
})

function onKbChange(id: unknown) {
  conversationRun.invalidate()
  streaming.value = false
  inputText.value = ''
  cancelFade()
  resetContext()
  ragStore.selectKb(id as number | undefined)
}

async function selectSession(session: RagSession) {
  if (session.kbId !== selectedKbId.value) return
  conversationRun.invalidate()
  streaming.value = false
  cancelFade()
  resetContext()
  await ragStore.selectSession(session)
  scrollToBottom()
}

async function handleCreateSession() {
  try {
    const session = await ragStore.createSession()
    selectSession(session)
  } catch {
    toast.error('创建问答失败')
  }
}

async function handleWelcomePrompt(prompt: string) {
  const kbId = selectedKbId.value
  if (sessionsLoading.value) return
  try {
    await openWelcomePrompt(prompt, {
      available: !!selectedKbId.value,
      createSession: ragStore.createSession,
      selectSession,
      setPrompt: (value) => { if (currentSession.value?.kbId === kbId) inputText.value = value },
      onUnavailable: () => toast.warning('请先选择知识库')
    })
  } catch {
    toast.error('创建问答失败')
  }
}

async function onRename(session: RagSession, title: string) {
  try {
    await ragStore.renameSessionTitle(session, title)
  } catch {
    toast.error('重命名失败')
  }
}

async function handleDeleteSession(id: number) {
  const ok = await confirm({ title: '删除确认', message: '确定删除该问答会话吗？', confirmText: '确定删除', danger: true })
  if (!ok) return
  const resetCurrent = shouldResetDeletedSession(currentSession.value?.id, id)
  try {
    if (resetCurrent) { conversationRun.invalidate(); streaming.value = false; cancelFade() }
    await ragStore.removeSession(id)
    if (resetCurrent) resetContext()
    toast.success('删除成功')
  } catch {
    toast.error('删除失败')
  }
}

async function clearMessages() {
  if (!currentSession.value) return
  const ok = await confirm({ title: '清空确认', message: '确定清空当前问答记录吗？', confirmText: '确定清空', danger: true })
  if (!ok) return
  try {
    cancelFade()
    resetContext()
    await clearRagMessages(currentSession.value.id)
    ragStore.clearMessages()
  } catch {
    toast.error('清空失败')
  }
}

onBeforeUnmount(() => {
  conversationRun.dispose()
  if (fadeTimer) clearTimeout(fadeTimer)
})

// ── 提示词选择器：输入框以 / 开头唤起，键盘交互在 ConversationComposer 内聚 ──
const pickerOpen = computed(() => !!currentSession.value && !streaming.value && inputText.value.startsWith('/'))
const pickerQuery = computed(() => (pickerOpen.value ? inputText.value.slice(1) : ''))

async function handlePromptUse(text: string, asSystem: boolean) {
  if (!asSystem) {
    inputText.value = text
    return
  }
  if (!currentSession.value) return
  try {
    await updateRagSessionPrompt(currentSession.value.id, text)
    currentSession.value.systemPrompt = text
    inputText.value = ''
    toast.success('已设为本会话系统提示词')
  } catch {
    toast.error('设置失败')
  }
}

async function clearSystemPrompt() {
  if (!currentSession.value) return
  try {
    await updateRagSessionPrompt(currentSession.value.id, '')
    currentSession.value.systemPrompt = ''
    toast.success('已移除系统提示词')
  } catch {
    toast.error('移除失败')
  }
}

async function handleSend() {
  const content = inputText.value.trim()
  if (!content || messagesLoading.value || streaming.value || !currentSession.value || currentSession.value.kbId !== selectedKbId.value) return

  noAnimateIdx.value = -1
  if (caretFading.value && streamText.value) {
    if (fadeTimer) { clearTimeout(fadeTimer); fadeTimer = null }
    noAnimateIdx.value = messages.value.length
    messages.value.push({ ...assistantBinding, role: 'assistant', content: streamText.value, sources: liveSources.value.length ? liveSources.value : undefined })
    caretFading.value = false
    resetStream()
  }

  inputText.value = ''
  messages.value.push({ role: 'user', content })
  void scrollToBottom()
  streamReply(messages.value[messages.value.length - 1])
}

/** 启动一轮流式问答（发送新问题与「重新生成」共用） */
function streamReply(user: ChatMessage, regenerateMessageId?: number) {
  if (!currentSession.value || currentSession.value.kbId !== selectedKbId.value) return
  const content = user.content
  streaming.value = true
  usage.value = null
  liveSources.value = []
  memoryRefs.value = []
  resetStream()
  thinkingState.start()
  artifact.newTurn()
  let firstToken = true
  const run = conversationRun.start(currentSession.value.id)
  streamActive = run.active
  assistantBinding = undefined

  ragChatStream(
    { sessionId: currentSession.value.id, question: content, regenerateMessageId, model: currentSession.value.modelName || undefined, webSearch: webSearch.value, useMemory: useMemory.value },
    (text) => {
      if (firstToken) {
        firstToken = false
        thinkingState.markGenerating()
      }
      appendStream(text)
      scheduleScroll()
    },
    (sources) => {
      // sources 帧先于 token 到达：点亮检索阶段并挂到 live 气泡
      liveSources.value = sources
      thinkingState.addPhase('retrieve', '检索知识库')
      scheduleScroll()
    },
    () => {
      flushStream()
      const finalText = streamText.value
      streaming.value = false
      thinkingState.finish()
      artifact.sync(finalText)
      finalizeStream(finalText, regenerateMessageId)
    },
    (err) => {
      streaming.value = false
      flushStream()
      thinkingState.finish()
      finalizeStream(streamText.value, regenerateMessageId)
      toast.error('问答失败：' + err)
    },
    run.signal,
    {
      isActive: run.active,
      onMessageIds: (ids: { userId: number; assistantId: number }) => {
        assistantBinding = bindTurnIds(messages.value, user, ids)
      },
      onUsage: (u) => { usage.value = u },
      onTitle: (title) => { if (currentSession.value) ragStore.setSessionTitle(currentSession.value.id, title) },
      onStatus: () => thinkingState.addPhase('websearch', '联网搜索中'),
      onMemory: (memories) => {
        memoryRefs.value = memories
        if (memories.length) thinkingState.addPhase('memory', '召回长期记忆')
      }
    }
  )
}

async function handleExtractMemory() {
  if (!currentSession.value || messages.value.length === 0) return
  try {
    const created = await extractMemory({
      scopeType: 'rag',
      scopeId: currentSession.value.id,
      sourceType: 'rag_session',
      sourceId: currentSession.value.id,
      messages: messages.value.map((msg) => ({ role: msg.role, content: msg.content }))
    })
    toast.success(created.length ? `已生成 ${created.length} 条记忆` : '没有可生成的记忆')
  } catch {
    toast.error('生成记忆失败')
  }
}

async function updatePreferences(session: RagSession, preferences: { pinned: boolean; favorite: boolean }) {
  try { await ragStore.setSessionPreferences(session, preferences) } catch { toast.error('更新会话偏好失败') }
}

async function shareConversation() { if (!currentSession.value) return; try { const url = new URL(window.location.href); url.searchParams.set('kb', String(currentSession.value.kbId)); url.searchParams.set('session', String(currentSession.value.id)); await navigator.clipboard.writeText(url.toString()); toast.success('会话链接已复制') } catch { toast.error('复制失败') } }
function exportConversation() { if (!currentSession.value) return; const body = messages.value.map((m) => `## ${m.role === 'user' ? 'User' : 'Assistant'}\n\n${m.content}`).join('\n\n'); const url = URL.createObjectURL(new Blob([`# ${currentSession.value.title}\n\n${body}`], { type: 'text/markdown;charset=utf-8' })); const a = document.createElement('a'); a.href = url; a.download = `${currentSession.value.title}.md`; a.click(); URL.revokeObjectURL(url) }
void clearMessages
void clearSystemPrompt
void handleExtractMemory

function handleStop() {
  conversationRun.stop()
}

async function copyMessage(msg: ChatMessage) {
  try {
    await navigator.clipboard.writeText(msg.content)
    toast.success('已复制')
  } catch {
    toast.error('复制失败')
  }
}

function regenerateMessage(idx: number) {
  if (messagesLoading.value || streaming.value || caretFading.value) return
  const target = regenerationTarget(messages.value, idx)
  if (!target) { toast.warning('缺少原问题，无法重新生成'); return }
  noAnimateIdx.value = -1
  scrollToBottom()
  streamReply(target.user, target.assistantId)
}

async function deleteMessage(idx: number) {
  if (messagesLoading.value || streaming.value || caretFading.value) return
  const message = messages.value[idx], session = currentSession.value
  if (!session || !message?.id) { toast.warning('请重新加载会话后重试'); return }
  try {
    await deletePersistedMessage(session.id, message.id)
    if (currentSession.value?.id === session.id) messages.value = messages.value.filter(m => m.id !== message.id)
    toast.success('已删除')
  } catch { toast.error('删除失败') }
}
</script>

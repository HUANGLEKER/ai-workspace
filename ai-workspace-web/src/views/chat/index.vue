<template>
  <AIWorkspaceLayout :context-open="inspectorSnapshot.open" :context-pinned="inspectorSnapshot.pinned" :context-title="inspectorTitle" @context-close="closeInspector" @context-pin="inspector.pin">
    <template #sidebar>
      <ConversationSidebar
        :sessions="sessions"
        :current-id="currentSession?.id ?? null"
        @select="selectSession"
        @rename="onRename"
        @delete="handleDeleteSession"
        @preferences="updatePreferences"
      >
        <template #top>
          <div class="mb-4 flex items-center px-1">
            <h2 class="text-base font-semibold text-ink">AI 对话</h2>
          </div>
          <label class="mb-2 block text-xs text-ink-muted">新会话模型<AppSelect v-model="selectedModel" :options="modelOptions" /></label>
          <AppButton variant="primary" :icon="Plus" block @click="handleCreateSession">新建对话</AppButton>
        </template>
      </ConversationSidebar>
    </template>
    <template #workspace>
      <div class="flex h-full flex-col"><WelcomeWorkspace v-if="!currentSession" @prompt="handleWelcomePrompt" />
      <template v-else><ConversationHeader :title="currentSession.title" :model="currentSession.modelName" :web-search="webSearch" :use-memory="useMemory" :show-artifact="!!artifact.active.value" :show-memory="memoryRefs.length > 0" @open-artifact="inspector.open('artifact')" @open-memory="inspector.open('memory')" @share="shareConversation" @export="exportConversation" />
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
            placeholder="输入消息..."
            :picker-open="pickerOpen"
            :picker-query="pickerQuery"
            @send="handleSend"
            @stop="handleStop"
            @prompt-use="handlePromptUse"
          />
        </template>
      </ConversationMessages></template></div>
    </template>
    <template #context>
      <ArtifactPanel v-if="inspectorSnapshot.kind === 'artifact'" :artifacts="artifact.artifacts.value" :active-id="artifact.activeId.value" :active="artifact.active.value" :fullscreen="artifact.fullscreen.value" :versions="artifact.versions.value" @select="artifact.select" @close="closeArtifactInspector" @toggle-fullscreen="artifact.fullscreen.value = !artifact.fullscreen.value" />
      <MemoryReferencePanel v-else-if="inspectorSnapshot.kind === 'memory'" :memories="memoryRefs" />
    </template>
  </AIWorkspaceLayout>
</template>

<script setup lang="ts">
import { createConversationRun, regenerationTarget, bindTurnIds } from '@/composables/conversationRun'
import { deleteChatMessage as deletePersistedMessage } from '@/api/chat'
/**
 * AI 对话页
 *
 * 在原有「会话列表 / 流式消息 / 输入区」基础上集成 Claude 风格高级能力：
 * 1. Thinking 状态展示（useThinkingPhases + ThinkingIndicator）：响应开始先展示
 *    Analyzing / Retrieving / Generating 阶段清单，由流生命周期驱动，不暴露内部 Prompt。
 * 2. Artifact 面板（useArtifactPanel + ArtifactPanel）：检测 Markdown/SQL/HTML/JSON/
 *    Mermaid/PRD/长代码 时自动右侧分屏预览，支持实时更新 / 全屏 / Copy / Download。
 * 3. 消息折叠（ChatMessageItem）：超过 300 行自动 Show More / Show Less。
 * 4. 会话性能（ChatMessageList）：消息超 1000 条启用虚拟滚动，保持 SSE 与自动滚动。
 *
 * 布局骨架（会话侧栏 / 消息流 / 输入区）与 RAG 页共用 Conversation* 组件，
 * 本组件只保留 chat 专属的数据 store、流式管线与交互状态。
 */
import { ref, computed, onMounted, onBeforeUnmount } from 'vue'
import { Plus } from 'lucide-vue-next'
import { storeToRefs } from 'pinia'
import type { ChatSession, ChatMessage, TokenUsage } from '@/types'
import { sendMessageStream, updateSessionPrompt } from '@/api/chat'
import { extractMemory, type MemoryReference } from '@/api/memory'
import { useChatStore } from '@/stores/chat'
import { AppButton, toast, confirm } from '@/components/ui'
import AIWorkspaceLayout from '@/components/chat/AIWorkspaceLayout.vue'
import ConversationSidebar from '@/components/chat/ConversationSidebar.vue'
import ConversationHeader from '@/components/chat/ConversationHeader.vue'
import WelcomeWorkspace from '@/components/chat/WelcomeWorkspace.vue'
import ConversationMessages from '@/components/chat/ConversationMessages.vue'
import ArtifactPanel from '@/components/chat/ArtifactPanel.vue'
import MemoryReferencePanel from '@/components/chat/MemoryReferencePanel.vue'
import { createInspectorState, openWelcomePrompt, resetConversationContext, shouldResetDeletedSession } from '@/components/chat/workspace'
import UnifiedComposer from '@/components/chat/UnifiedComposer.vue'
import { useStreamingMarkdown } from '@/composables/useStreamingMarkdown'
import { useThinkingPhases } from '@/composables/useThinkingPhases'
import { useArtifactPanel } from '@/composables/useArtifactPanel'

// 数据状态收敛在 chat store；本组件只保留流式管线与交互状态
const chatStore = useChatStore()
const { sessions, sessionsLoading, messagesLoading, currentSession, messages, selectedModel, modelOptions } = storeToRefs(chatStore)
const inputText = ref('')
const streaming = ref(false)
const webSearch = ref(false)
const useMemory = ref(false)
const memoryRefs = ref<MemoryReference[]>([])
const caretFading = ref(false)
const noAnimateIdx = ref(-1)

const messagesRef = ref<InstanceType<typeof ConversationMessages> | null>(null)
const thinkingState = useThinkingPhases()
const artifact = useArtifactPanel()
const inspector = createInspectorState()
const inspectorSnapshot = inspector.snapshot
const inspectorTitle = computed(() => inspectorSnapshot.value.kind === 'artifact' ? '内容产物' : '记忆摘要')
function closeInspector() { if (inspectorSnapshot.value.kind === 'artifact') artifact.close(); inspector.close() }
function closeArtifactInspector() { artifact.close(); inspector.close() }
function resetContext() { resetConversationContext({ clearMemory: () => { memoryRefs.value = [] }, clearSources: () => {}, resetArtifact: artifact.reset, resetInspector: inspector.reset }) }

const usage = ref<TokenUsage | null>(null)
// 流式 Markdown：display 每帧至多刷新一次；onUpdate 同步驱动 Artifact 实时预览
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
  if (regenerateMessageId && !binding && currentSession.value) {
    // 即使没有收到 message_ids，服务端也可能已完成回退。
    void chatStore.selectSession(currentSession.value, {
      targetId: regenerateMessageId,
      partial: finalText ? { role: 'assistant', content: finalText } : undefined
    }).then(() => { if (active()) scrollToBottom() })
    cancelFade()
    return
  }
  if (!finalText) {
    caretFading.value = false
    resetStream()
    thinkingState.reset()
    return
  }
  caretFading.value = true
  fadeTimer = setTimeout(() => {
    fadeTimer = null
    if (!active()) return
    noAnimateIdx.value = messages.value.length
    messages.value.push({ ...binding, role: 'assistant', content: finalText })
    caretFading.value = false
    resetStream()
    thinkingState.reset()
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
void sessionsLoading
void memoryRefsTitle

onMounted(async () => {
  await Promise.all([chatStore.loadModels(), chatStore.loadSessions()])
  const sessionId = Number(new URLSearchParams(window.location.search).get('session'))
  const sharedSession = sessions.value.find((session) => session.id === sessionId)
  if (sharedSession) await selectSession(sharedSession)
})

async function selectSession(session: ChatSession) {
  conversationRun.invalidate()
  streaming.value = false
  cancelFade()
  resetContext()
  await chatStore.selectSession(session)
  scrollToBottom()
}

async function handleCreateSession() {
  try {
    const session = await chatStore.createSession()
    selectSession(session)
  } catch {
    toast.error('创建对话失败')
  }
}

async function handleWelcomePrompt(prompt: string) {
  try {
    await openWelcomePrompt(prompt, {
      available: true,
      createSession: chatStore.createSession,
      selectSession,
      setPrompt: (value) => { inputText.value = value },
      onUnavailable: () => {}
    })
  } catch {
    toast.error('创建对话失败')
  }
}

async function onRename(session: ChatSession, title: string) {
  try {
    await chatStore.renameSessionTitle(session, title) // 乐观更新，失败自动回滚
  } catch {
    toast.error('重命名失败')
  }
}

async function handleDeleteSession(id: number) {
  const ok = await confirm({ title: '删除确认', message: '确定删除该对话吗？', confirmText: '确定删除', danger: true })
  if (!ok) return
  const resetCurrent = shouldResetDeletedSession(currentSession.value?.id, id)
  try {
    if (resetCurrent) { conversationRun.invalidate(); streaming.value = false; cancelFade() }
    await chatStore.removeSession(id)
    if (resetCurrent) resetContext()
    toast.success('删除成功')
  } catch {
    toast.error('删除失败')
  }
}

async function clearMessages() {
  const ok = await confirm({ title: '清空确认', message: '确定清空当前对话记录吗？', confirmText: '确定清空', danger: true })
  if (ok) {
    cancelFade()
    resetContext()
    chatStore.clearMessages()
  }
}

onBeforeUnmount(() => {
  conversationRun.dispose()
  if (fadeTimer) clearTimeout(fadeTimer)
})

// ── 提示词选择器（P1-5）：输入框以 / 开头唤起，键盘交互在 ConversationComposer 内聚 ──
const pickerOpen = computed(() => !!currentSession.value && !streaming.value && inputText.value.startsWith('/'))
const pickerQuery = computed(() => (pickerOpen.value ? inputText.value.slice(1) : ''))

async function handlePromptUse(text: string, asSystem: boolean) {
  if (!asSystem) {
    inputText.value = text
    return
  }
  if (!currentSession.value) return
  try {
    await updateSessionPrompt(currentSession.value.id, text)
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
    await updateSessionPrompt(currentSession.value.id, '')
    currentSession.value.systemPrompt = ''
    toast.success('已移除系统提示词')
  } catch {
    toast.error('移除失败')
  }
}

async function handleSend() {
  const content = inputText.value.trim()
  if (!content || messagesLoading.value || streaming.value || !currentSession.value) return

  noAnimateIdx.value = -1
  if (caretFading.value && streamText.value) {
    if (fadeTimer) { clearTimeout(fadeTimer); fadeTimer = null }
    noAnimateIdx.value = messages.value.length
    messages.value.push({ ...assistantBinding, role: 'assistant', content: streamText.value })
    caretFading.value = false
    resetStream()
  }

  inputText.value = ''
  messages.value.push({ role: 'user', content })
  void scrollToBottom()
  streamReply(messages.value[messages.value.length - 1])
}

/** 启动一轮流式回复（发送新消息与「重新生成」共用） */
function streamReply(user: ChatMessage, regenerateMessageId?: number) {
  if (!currentSession.value) return
  const content = user.content
  streaming.value = true
  usage.value = null
  memoryRefs.value = []
  resetStream()
  thinkingState.start() // Feature 1：先展示思考阶段
  artifact.newTurn()
  let firstToken = true
  const run = conversationRun.start(currentSession.value.id)
  streamActive = run.active
  assistantBinding = undefined

  sendMessageStream(
    currentSession.value.id,
    content,
    (text) => {
      if (firstToken) {
        firstToken = false
        thinkingState.markGenerating() // 首 token 到达：点亮「Generating」
      }
      appendStream(text)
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
      toast.error('发送失败：' + err)
    },
    run.signal,
    (u) => {
      usage.value = u
    },
    (title) => {
      // 后端用首条消息自动生成了标题：同步更新侧边栏与标题栏
      if (currentSession.value) chatStore.setSessionTitle(currentSession.value.id, title)
    },
    {
      regenerateMessageId,
      isActive: run.active,
      onMessageIds: (ids: { userId: number; assistantId: number }) => {
        assistantBinding = bindTurnIds(messages.value, user, ids)
      },
      webSearch: webSearch.value,
      useMemory: useMemory.value,
      // 联网搜索状态帧：点亮 thinking 指示器的「联网搜索中」阶段（不进入答案正文）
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
      scopeType: 'chat',
      scopeId: currentSession.value.id,
      sourceType: 'chat_session',
      sourceId: currentSession.value.id,
      messages: messages.value.map((msg) => ({ role: msg.role, content: msg.content }))
    })
    toast.success(created.length ? `已生成 ${created.length} 条记忆` : '没有可生成的记忆')
  } catch {
    toast.error('生成记忆失败')
  }
}

async function updatePreferences(session: ChatSession, preferences: { pinned: boolean; favorite: boolean }) {
  try { await chatStore.setSessionPreferences(session, preferences) } catch { toast.error('更新会话偏好失败') }
}

async function shareConversation() { if (!currentSession.value) return; try { const url = new URL(window.location.href); url.searchParams.set('session', String(currentSession.value.id)); await navigator.clipboard.writeText(url.toString()); toast.success('会话链接已复制') } catch { toast.error('复制失败') } }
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

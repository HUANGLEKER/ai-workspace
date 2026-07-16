import { computed, ref } from 'vue'
import type { AgentStep } from '@/api/agent'

export type RunTargetType = 'agent' | 'team'
export type RunWorkspaceTab = 'timeline' | 'output' | 'context'
export type RunToken = { type: RunTargetType; id: number; generation: number }

export function createRunWorkspaceState() {
  const panelOpen = ref(false)
  const type = ref<RunTargetType | null>(null)
  const id = ref<number | null>(null)
  const tab = ref<RunWorkspaceTab>('timeline')
  const running = ref(false)
  const output = ref('')
  const steps = ref<Record<string, unknown>[]>([])
  const error = ref('')
  let generation = 0
  let activeToken: RunToken | null = null

  const snapshot = computed(() => ({ open: panelOpen.value, type: type.value, id: id.value, tab: tab.value }))

  function open(targetType: RunTargetType, targetId: number) {
    if (running.value) {
      panelOpen.value = true
      return
    }
    if (type.value !== targetType || id.value !== targetId) {
      output.value = ''
      steps.value = []
      error.value = ''
    }
    type.value = targetType
    id.value = targetId
    tab.value = 'timeline'
    panelOpen.value = true
  }

  function selectTab(next: RunWorkspaceTab) { tab.value = next }
  function beginRun(): RunToken {
    if (!type.value || id.value == null) throw new Error('Run target is not selected')
    const token = { type: type.value, id: id.value, generation: ++generation }
    activeToken = token
    running.value = true
    output.value = ''
    steps.value = []
    error.value = ''
    return token
  }
  function start() { return beginRun() }
  function close(): 'closed' | 'background' {
    panelOpen.value = false
    if (running.value) return 'background'
    type.value = null
    id.value = null
    tab.value = 'timeline'
    return 'closed'
  }

  const isActive = (token: RunToken) => activeToken?.generation === token.generation && activeToken.type === token.type && activeToken.id === token.id
  function handlersFor(token: RunToken) { return {
    onStep(step: AgentStep) { if (isActive(token)) steps.value = [...steps.value, step as unknown as Record<string, unknown>] },
    onAnswer(answer: string) { if (isActive(token)) output.value = answer || '(无输出)' },
    onMemory(memories: unknown[]) {
      if (!isActive(token)) return
      if (memories.length) steps.value = [{ type: 'memory', content: `已召回 ${memories.length} 条记忆` }, ...steps.value]
    },
    onDone() { if (isActive(token)) { running.value = false; activeToken = null } },
    onError(message: string) { if (isActive(token)) { error.value = message; running.value = false; activeToken = null } }
  } }

  const handlers = {
    onStep(step: AgentStep) { if (activeToken) handlersFor(activeToken).onStep(step) },
    onAnswer(answer: string) { if (activeToken) handlersFor(activeToken).onAnswer(answer) },
    onMemory(memories: unknown[]) { if (activeToken) handlersFor(activeToken).onMemory(memories) },
    onDone() { if (activeToken) handlersFor(activeToken).onDone() },
    onError(message: string) { if (activeToken) handlersFor(activeToken).onError(message) }
  }

  return { snapshot, running, output, steps, error, open, selectTab, start, beginRun, handlersFor, isActive, close, handlers }
}

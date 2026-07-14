import { computed, ref } from 'vue'
import type { AgentStep } from '@/api/agent'

export type RunTargetType = 'agent' | 'team'
export type RunWorkspaceTab = 'timeline' | 'output' | 'context'

export function createRunWorkspaceState() {
  const panelOpen = ref(false)
  const type = ref<RunTargetType | null>(null)
  const id = ref<number | null>(null)
  const tab = ref<RunWorkspaceTab>('timeline')
  const running = ref(false)
  const output = ref('')
  const steps = ref<Record<string, unknown>[]>([])
  const error = ref('')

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
  function start() {
    running.value = true
    output.value = ''
    steps.value = []
    error.value = ''
  }
  function close(): 'closed' | 'background' {
    panelOpen.value = false
    if (running.value) return 'background'
    type.value = null
    id.value = null
    tab.value = 'timeline'
    return 'closed'
  }

  const handlers = {
    onStep(step: AgentStep) { steps.value = [...steps.value, step as unknown as Record<string, unknown>] },
    onAnswer(answer: string) { output.value = answer || '(无输出)' },
    onMemory(memories: unknown[]) {
      if (memories.length) steps.value = [{ type: 'memory', content: `已召回 ${memories.length} 条记忆` }, ...steps.value]
    },
    onDone() { running.value = false },
    onError(message: string) { error.value = message; running.value = false }
  }

  return { snapshot, running, output, steps, error, open, selectTab, start, close, handlers }
}

import { computed, ref } from 'vue'
import type { WorkflowRunStep } from '@/api/workflow'

export type WorkflowPanelKind = 'definition' | 'run' | 'steps' | 'approval'

export function createWorkflowWorkspaceState() {
  const openState = ref(false)
  const kind = ref<WorkflowPanelKind>('definition')
  const id = ref<number | null>(null)
  const definition = ref('')
  const runOutput = ref('')
  const runStatus = ref('')
  const runSteps = ref<WorkflowRunStep[]>([])
  const snapshot = computed(() => ({ open: openState.value, kind: kind.value, id: id.value }))

  function open(nextKind: WorkflowPanelKind, nextId: number | null = null) {
    kind.value = nextKind
    id.value = nextId
    openState.value = true
  }

  function close() { openState.value = false }
  function reopen() { openState.value = true }

  return { snapshot, definition, runOutput, runStatus, runSteps, open, close, reopen }
}

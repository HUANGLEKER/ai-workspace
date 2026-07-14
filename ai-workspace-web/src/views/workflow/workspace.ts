import { computed, ref } from 'vue'
import type { Workflow, WorkflowRunStep } from '@/api/workflow'

export type WorkflowPanelKind = 'definition' | 'run' | 'steps' | 'approval'
export type WorkflowRunToken = { workflowId: number; generation: number }
export type WorkflowRequestChannel = 'workflows' | 'runs' | 'approvals' | 'steps' | 'models'
export type WorkflowRequestTicket = { channel: WorkflowRequestChannel; generation: number; contextGeneration: number; id: number | null }
export type WorkflowMutationPayload = Pick<Workflow, 'name' | 'description' | 'definition' | 'model' | 'enabled'>
export const immersiveCanvasViewportClass = 'min-h-0 flex-1 overflow-auto overscroll-contain'

export function toWorkflowMutationPayload(source: Workflow): WorkflowMutationPayload {
  return {
    name: source.name,
    description: source.description,
    definition: source.definition,
    model: source.model,
    enabled: source.enabled
  }
}

export async function submitWorkflowMutation(
  api: { add: (payload: WorkflowMutationPayload) => Promise<unknown>; update: (payload: WorkflowMutationPayload & { id: number }) => Promise<unknown> },
  source: Workflow,
  editingId: number | null
) {
  const payload = toWorkflowMutationPayload(source)
  if (editingId == null) return api.add(payload)
  return api.update({ id: editingId, ...payload })
}

export async function settleWorkflowMutation(action: () => Promise<unknown>): Promise<boolean> {
  try {
    await action()
    return true
  } catch {
    return false
  }
}

export function createWorkflowWorkspaceState() {
  const openState = ref(false)
  const kind = ref<WorkflowPanelKind>('definition')
  const id = ref<number | null>(null)
  const runOutput = ref('')
  const runStatus = ref('')
  const runError = ref('')
  const runSteps = ref<WorkflowRunStep[]>([])
  const running = ref(false)
  const currentRunWorkflowId = ref<number | null>(null)
  const snapshot = computed(() => ({ open: openState.value, kind: kind.value, id: id.value }))
  const requestGenerations = new Map<WorkflowRequestChannel, number>()
  let contextGeneration = 0
  let runGeneration = 0
  let activeRun: WorkflowRunToken | null = null
  let disposed = false

  function invalidateRun() {
    activeRun = null
    running.value = false
  }

  function open(nextKind: WorkflowPanelKind, nextId: number | null = null) {
    if (kind.value !== nextKind || id.value !== nextId) {
      contextGeneration++
    }
    kind.value = nextKind
    id.value = nextId
    openState.value = true
  }

  function close() { openState.value = false }
  function reopen() { if (!disposed) openState.value = true }

  function beginRun(workflowId: number): WorkflowRunToken {
    const token = { workflowId, generation: ++runGeneration }
    activeRun = token
    currentRunWorkflowId.value = workflowId
    running.value = true
    runOutput.value = ''
    runStatus.value = ''
    runError.value = ''
    return token
  }

  function isActiveRun(token: WorkflowRunToken) {
    return !disposed && activeRun?.workflowId === token.workflowId && activeRun.generation === token.generation
  }

  function completeRun(token: WorkflowRunToken, status: string, output: string) {
    if (!isActiveRun(token)) return
    runStatus.value = status
    runOutput.value = output
    runError.value = ''
    running.value = false
    activeRun = null
  }

  function failRun(token: WorkflowRunToken, message: string) {
    if (!isActiveRun(token)) return
    runStatus.value = 'failed'
    runOutput.value = ''
    runError.value = message
    running.value = false
    activeRun = null
  }

  function issueRequest(channel: WorkflowRequestChannel, requestId: number | null = null): WorkflowRequestTicket {
    const generation = (requestGenerations.get(channel) || 0) + 1
    requestGenerations.set(channel, generation)
    return { channel, generation, contextGeneration, id: requestId }
  }

  function acceptRequest(ticket: WorkflowRequestTicket, channel: WorkflowRequestChannel, requestId: number | null = null) {
    return !disposed && ticket.channel === channel && ticket.id === requestId && ticket.contextGeneration === contextGeneration && requestGenerations.get(channel) === ticket.generation
  }

  function dispose() {
    disposed = true
    contextGeneration++
    invalidateRun()
    openState.value = false
  }

  return { snapshot, runOutput, runStatus, runError, runSteps, running, currentRunWorkflowId, open, close, reopen, beginRun, completeRun, failRun, issueRequest, acceptRequest, dispose }
}

const focusableSelector = 'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

export function createImmersiveDialogController(requestClose: () => void) {
  let dialog: HTMLElement | null = null
  let opener: HTMLElement | null = null
  let previousOverflow = ''
  let active = false

  function focusable() { return Array.from(dialog?.querySelectorAll<HTMLElement>(focusableSelector) || []) }
  function open(element: HTMLElement) {
    dialog = element
    opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    active = true
    ;(focusable()[0] || dialog).focus()
  }
  function keydown(event: KeyboardEvent) {
    if (event.key === 'Escape') { event.preventDefault(); requestClose(); return }
    if (event.key !== 'Tab') return
    const items = focusable()
    if (!items.length) { event.preventDefault(); dialog?.focus(); return }
    const first = items[0], last = items[items.length - 1]
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus() }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
  }
  function close() {
    if (!active) return
    document.body.style.overflow = previousOverflow
    opener?.isConnected && opener.focus()
    dialog = null
    opener = null
    active = false
  }
  return { open, keydown, close }
}

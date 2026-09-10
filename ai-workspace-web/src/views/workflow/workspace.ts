import { computed, ref } from 'vue'
import type { Workflow, WorkflowRunAccepted, WorkflowRunEvent, WorkflowRunRecord, WorkflowRunStep } from '@/api/workflow'
import { isWorkflowTerminal } from '@/api/workflow-status'

export type WorkflowPanelKind = 'definition' | 'run' | 'steps' | 'approval'
export type WorkflowRunToken = { workflowId: number; generation: number; idempotencyKey: string; input: string; useMemory: boolean }
export type WorkflowRequestChannel = 'workflows' | 'runs' | 'approvals' | 'steps' | 'models'
export type WorkflowRequestTicket = { channel: WorkflowRequestChannel; generation: number; contextGeneration: number; id: number | null }
export type WorkflowMutationPayload = Pick<Workflow, 'name' | 'description' | 'definition' | 'model' | 'enabled'>
export const immersiveCanvasViewportClass = 'min-h-0 flex-1 overflow-auto overscroll-contain'
const knownRunEvents = new Set(['RUN_CREATED', 'RUN_DISPATCHING', 'RUN_STARTED', 'RUN_RUNNING', 'RUN_PENDING', 'RUN_CHECKPOINTED', 'RUN_WAITING', 'RUN_APPROVAL_REQUIRED', 'RUN_SUCCEEDED', 'RUN_FAILED', 'RUN_UNKNOWN', 'RUN_CANCELLED', 'APPROVAL_APPROVED', 'APPROVAL_REJECTED'])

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
  const currentRunId = ref<number | null>(null)
  const lastSequence = ref(0)
  const streamError = ref('')
  const needsRefresh = ref(false)
  const hasUnconfirmedAttempt = ref(false)
  const canRetry = computed(() => isWorkflowTerminal(runStatus.value) && runStatus.value !== 'UNKNOWN')
  const snapshot = computed(() => ({ open: openState.value, kind: kind.value, id: id.value }))
  const requestGenerations = new Map<WorkflowRequestChannel, number>()
  let contextGeneration = 0
  let runGeneration = 0
  let activeRun: WorkflowRunToken | null = null
  const pendingAttempts = new Map<number, WorkflowRunToken>()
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

  function beginRun(workflowId: number, input = '', useMemory = false): WorkflowRunToken {
    if (activeRun?.workflowId === workflowId && activeRun.idempotencyKey && (!currentRunId.value || running.value)) {
      running.value = true
      runError.value = ''
      return activeRun
    }
    const pending = pendingAttempts.get(workflowId)
    const token = { workflowId, generation: ++runGeneration, idempotencyKey: pending?.idempotencyKey || crypto.randomUUID(), input: pending?.input ?? input, useMemory: pending?.useMemory ?? useMemory }
    pendingAttempts.set(workflowId, token)
    hasUnconfirmedAttempt.value = true
    selectRun(token)
    return token
  }

  function beginTracking(workflowId: number): WorkflowRunToken {
    const token = { workflowId, generation: ++runGeneration, idempotencyKey: '', input: '', useMemory: false }
    hasUnconfirmedAttempt.value = false
    selectRun(token)
    return token
  }

  function selectRun(token: WorkflowRunToken) {
    activeRun = token
    currentRunWorkflowId.value = token.workflowId
    running.value = true
    runOutput.value = ''
    runStatus.value = ''
    runError.value = ''
    currentRunId.value = null
    lastSequence.value = 0
    runSteps.value = []
    streamError.value = ''
    needsRefresh.value = false
  }

  function acceptRun(token: WorkflowRunToken, accepted: WorkflowRunAccepted) {
    if (!isActiveRun(token)) return false
    if (pendingAttempts.get(token.workflowId)?.idempotencyKey === token.idempotencyKey) pendingAttempts.delete(token.workflowId)
    hasUnconfirmedAttempt.value = false
    currentRunId.value = accepted.runId
    runStatus.value = accepted.status
    running.value = !isWorkflowTerminal(accepted.status)
    needsRefresh.value = true
    return true
  }

  function applyEvent(event: WorkflowRunEvent) {
    if (disposed || event.runId !== currentRunId.value || !Number.isSafeInteger(event.sequence) || event.sequence <= lastSequence.value) return false
    lastSequence.value = event.sequence
    // Events intentionally omit outputs/steps. Read these from the owned REST snapshot.
    needsRefresh.value = true
    if (knownRunEvents.has(event.type) && event.status && !isWorkflowTerminal(runStatus.value)) {
      runStatus.value = event.status
      running.value = !isWorkflowTerminal(event.status)
    }
    return true
  }

  function restoreSnapshot(run: WorkflowRunRecord, steps: WorkflowRunStep[], sequence = lastSequence.value) {
    if (disposed || run.id !== currentRunId.value || sequence < lastSequence.value) return false
    if (isWorkflowTerminal(runStatus.value) && run.status !== runStatus.value) return false
    runStatus.value = run.status
    runOutput.value = run.output || ''
    runError.value = run.errorMsg || ''
    runSteps.value = steps
    running.value = !isWorkflowTerminal(run.status)
    lastSequence.value = sequence
    streamError.value = ''
    needsRefresh.value = false
    return true
  }

  function failStream(message: string) { if (!disposed) streamError.value = message }

  function isActiveRun(token: WorkflowRunToken) {
    return !disposed && activeRun?.workflowId === token.workflowId && activeRun.generation === token.generation
  }

  function completeRun(token: WorkflowRunToken, status: string, output: string) {
    if (!isActiveRun(token)) return
    runStatus.value = status
    runOutput.value = output
    runError.value = ''
    running.value = false
    pendingAttempts.delete(token.workflowId)
    hasUnconfirmedAttempt.value = false
    activeRun = null
  }

  function failRun(token: WorkflowRunToken, message: string) {
    if (!isActiveRun(token)) return
    runStatus.value = ''
    runOutput.value = ''
    runError.value = message
    running.value = false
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

  return { snapshot, runOutput, runStatus, runError, runSteps, running, currentRunWorkflowId, currentRunId, lastSequence, streamError, needsRefresh, canRetry, hasUnconfirmedAttempt, open, close, reopen, beginRun, beginTracking, acceptRun, applyEvent, restoreSnapshot, failStream, completeRun, failRun, issueRequest, acceptRequest, dispose }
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

import { streamEventSSE } from '@/api/sse'
import {
  getWorkflowRun,
  isWorkflowTerminal,
  type WorkflowRunEvent,
  type WorkflowRunRecord,
} from '@/api/workflow'

export interface SubscribeWorkflowEventsOptions {
  runId: number
  eventsUrl?: string
  signal: AbortSignal
  onEvent: (event: WorkflowRunEvent) => void
  onTerminal?: (snapshot?: WorkflowRunRecord) => void
  onError?: (message: string) => void
  baseDelayMs?: number
  maxDelayMs?: number
  maxReconnectAttempts?: number
}

export function subscribeWorkflowRunEvents(opts: SubscribeWorkflowEventsOptions): void {
  const url = opts.eventsUrl || `/api/workflow/run/${opts.runId}/events`
  const baseDelay = opts.baseDelayMs ?? 500
  const maxDelay = opts.maxDelayMs ?? 8000
  const maxAttempts = opts.maxReconnectAttempts ?? 20

  let cursor: number | undefined
  let terminalReached = false
  let streamErrorSeen = false
  let attempt = 0
  let timer: ReturnType<typeof setTimeout> | null = null

  const cleanupTimer = () => {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
  }

  opts.signal.addEventListener('abort', cleanupTimer, { once: true })

  const scheduleReconnect = (lastErr?: string) => {
    if (opts.signal.aborted || terminalReached) return
    if (attempt >= maxAttempts) {
      opts.onError?.(lastErr || '工作流事件流重连次数已达上限，请手动刷新')
      return
    }
    const delay = Math.min(maxDelay, baseDelay * 2 ** attempt)
    attempt += 1
    cleanupTimer()
    timer = setTimeout(() => {
      timer = null
      void connect()
    }, delay)
  }

  const checkSnapshotAndMaybeReconnect = async (lastErr?: string) => {
    if (opts.signal.aborted || terminalReached) return
    try {
      const snapshot = await getWorkflowRun(opts.runId)
      if (opts.signal.aborted || terminalReached) return
      if (snapshot && isWorkflowTerminal(snapshot.status)) {
        terminalReached = true
        opts.onTerminal?.(snapshot)
        return
      }
    } catch {
      // Snapshot check failed; retry with backoff below.
    }
    scheduleReconnect(lastErr)
  }

  const connect = async (): Promise<void> => {
    if (opts.signal.aborted || terminalReached) return
    streamErrorSeen = false

    const connection = new AbortController()
    await streamEventSSE(url, {
      lastEventId: cursor,
      signal: AbortSignal.any([opts.signal, connection.signal]),
      onEvent: (frame) => {
        if (opts.signal.aborted || connection.signal.aborted || terminalReached) return
        if (frame.event === 'error') {
          streamErrorSeen = true
          return
        }
        let evt: WorkflowRunEvent
        try {
          evt = JSON.parse(frame.data) as WorkflowRunEvent
          if (
            evt.runId !== opts.runId ||
            !Number.isSafeInteger(evt.sequence) ||
            evt.sequence < 1 ||
            (frame.id && Number(frame.id) !== evt.sequence) ||
            !evt.type
          )
            throw new Error('无效的工作流事件')
        } catch {
          // Abort this connection so later frames cannot advance past a broken event.
          streamErrorSeen = true
          connection.abort()
          return
        }
        if (cursor !== undefined && evt.sequence <= cursor) return
        opts.onEvent(evt)
        cursor = evt.sequence
        attempt = 0
        if (evt.status && isWorkflowTerminal(evt.status)) {
          terminalReached = true
          opts.onTerminal?.()
        }
      },
      onDone: () => {
        if (opts.signal.aborted) return
        if (terminalReached) return
        void checkSnapshotAndMaybeReconnect(
          streamErrorSeen ? '事件流异常中断，正在重连' : undefined,
        )
      },
      onError: (err) => {
        if (opts.signal.aborted || terminalReached) return
        void checkSnapshotAndMaybeReconnect(err)
      },
    })
  }

  void connect()
}

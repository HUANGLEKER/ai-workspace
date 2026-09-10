import { getWorkflowRun, listWorkflowRunSteps, type WorkflowRunAccepted, type WorkflowRunEvent } from '@/api/workflow'
import { streamEventSSE } from '@/api/sse'
import type { createWorkflowWorkspaceState } from './workspace'

type Workspace = ReturnType<typeof createWorkflowWorkspaceState>
type Dependencies = { getRun: typeof getWorkflowRun; getSteps: typeof listWorkflowRunSteps; stream: typeof streamEventSSE }

/** Owns one run subscription; epochs fence all async replies after switching or unmount. */
export function createWorkflowRunTracker(state: Workspace, api: Dependencies = { getRun: getWorkflowRun, getSteps: listWorkflowRunSteps, stream: streamEventSSE }, onRefresh: () => void = () => {}) {
  let epoch = 0
  let controller: AbortController | undefined
  let wake: (() => void) | undefined
  let refreshTimer: ReturnType<typeof setTimeout> | undefined
  function stop() {
    epoch++
    controller?.abort()
    wake?.()
    clearTimeout(refreshTimer)
    refreshTimer = undefined
  }
  async function follow(accepted: WorkflowRunAccepted) {
    stop()
    const version = epoch
    const active = () => version === epoch && state.currentRunId.value === accepted.runId
    let refreshing: Promise<boolean> | undefined
    const refresh = (): Promise<boolean> => {
      if (refreshing) return refreshing
      const sequence = state.lastSequence.value
      refreshing = (async () => {
        try {
          const [run, steps] = await Promise.all([api.getRun(accepted.runId), api.getSteps(accepted.runId)])
          if (!active()) return false
          const applied = state.restoreSnapshot(run, steps, sequence)
          if (applied) onRefresh()
          return applied
        } catch (error) {
          if (active()) state.failStream(error instanceof Error ? error.message : '运行状态加载失败')
          return false
        }
      })().finally(() => { refreshing = undefined })
      return refreshing
    }
    const scheduleRefresh = () => {
      if (refreshTimer) return
      refreshTimer = setTimeout(async () => {
        refreshTimer = undefined
        await refresh()
        if (active() && !state.running.value) controller?.abort()
        else if (active() && state.needsRefresh.value) scheduleRefresh()
      }, 200)
    }
    const pause = () => new Promise<void>(resolve => {
      const timer = setTimeout(() => { wake = undefined; resolve() }, 1000)
      wake = () => { clearTimeout(timer); wake = undefined; resolve() }
    })

    let snapshotOK = await refresh()
    while (active()) {
      if (snapshotOK && !state.running.value) break
      // A failed REST request is retried without issuing another run POST.
      if (!snapshotOK) {
        await pause()
        if (!active()) break
        snapshotOK = await refresh()
        continue
      }
      controller = new AbortController()
      const signal = controller.signal
      await api.stream(accepted.eventsUrl, {
        signal, lastEventId: state.lastSequence.value,
        onEvent(frame) {
          if (!active()) return
          try {
            const event: WorkflowRunEvent = JSON.parse(frame.data)
            if (frame.event !== 'workflow' || String(event.sequence) !== frame.id || typeof event.type !== 'string') throw new Error('运行事件格式异常')
            if (state.applyEvent(event)) scheduleRefresh()
            if (!state.running.value) controller?.abort()
          } catch (error) {
            state.failStream(error instanceof Error ? error.message : '运行事件格式异常')
            controller?.abort()
          }
        },
        onError(message) { if (active()) state.failStream(message) },
        onDone() {}
      })
      if (!active()) break
      clearTimeout(refreshTimer)
      refreshTimer = undefined
      snapshotOK = await refresh()
      if (!active() || (snapshotOK && !state.running.value)) break
      await pause()
    }
    if (active()) {
      clearTimeout(refreshTimer)
      refreshTimer = undefined
      controller?.abort()
    }
  }
  return { follow, stop }
}

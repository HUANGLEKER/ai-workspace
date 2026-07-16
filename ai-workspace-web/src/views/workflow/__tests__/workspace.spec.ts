import { describe, expect, it, vi } from 'vitest'
import { createImmersiveDialogController, createWorkflowWorkspaceState, immersiveCanvasViewportClass, settleWorkflowMutation, submitWorkflowMutation, toWorkflowMutationPayload } from '../workspace'

describe('immersive canvas viewport', () => {
  it('allows both horizontal and vertical scrolling on short mobile viewports', () => {
    expect(immersiveCanvasViewportClass).toContain('overflow-auto')
    expect(immersiveCanvasViewportClass).not.toContain('overflow-x-auto')
    expect(immersiveCanvasViewportClass).toContain('min-h-0')
  })
})

describe('createWorkflowWorkspaceState', () => {
  it('opens each workflow context without coupling panel visibility to its content', () => {
    const workspace = createWorkflowWorkspaceState()

    workspace.open('definition', 7)
    expect(workspace.snapshot.value).toEqual({ open: true, kind: 'definition', id: 7 })

    workspace.open('run', 7)
    expect(workspace.snapshot.value).toEqual({ open: true, kind: 'run', id: 7 })
  })

  it('closes the panel while retaining its last context for a lossless reopen', () => {
    const workspace = createWorkflowWorkspaceState()
    workspace.open('steps', 31)

    workspace.close()

    expect(workspace.snapshot.value).toEqual({ open: false, kind: 'steps', id: 31 })
    workspace.reopen()
    expect(workspace.snapshot.value).toEqual({ open: true, kind: 'steps', id: 31 })
  })

  it('keeps run results when switching or closing panels', () => {
    const workspace = createWorkflowWorkspaceState()
    workspace.runOutput.value = 'completed output'
    workspace.runStatus.value = 'completed'
    workspace.runSteps.value = [{ id: 1, runId: 7, nodeId: 'draft', nodeType: 'llm', status: 'SUCCESS' }]

    workspace.open('run', 7)
    workspace.open('approval', 42)
    workspace.close()

    expect(workspace.runOutput.value).toBe('completed output')
    expect(workspace.runStatus.value).toBe('completed')
    expect(workspace.runSteps.value).toEqual([{ id: 1, runId: 7, nodeId: 'draft', nodeType: 'llm', status: 'SUCCESS' }])
  })

  it('isolates out-of-order runs by workflow id and generation', () => {
    const workspace = createWorkflowWorkspaceState()
    workspace.open('run', 7)
    const runA = workspace.beginRun(7)
    workspace.open('run', 9)
    const runB = workspace.beginRun(9)

    workspace.completeRun(runA, 'completed', 'stale A')
    expect(workspace.running.value).toBe(true)
    expect(workspace.runOutput.value).toBe('')

    workspace.completeRun(runB, 'completed', 'current B')
    expect(workspace.running.value).toBe(false)
    expect(workspace.runOutput.value).toBe('current B')
  })

  it('keeps the active run across panel changes while invalidating request tickets', () => {
    const workspace = createWorkflowWorkspaceState()
    workspace.open('run', 7)
    const run = workspace.beginRun(7)
    const listTicket = workspace.issueRequest('workflows')
    const stepsTicket = workspace.issueRequest('steps', 31)

    workspace.open('steps', 31)
    expect(workspace.acceptRequest(listTicket, 'workflows')).toBe(false)
    expect(workspace.acceptRequest(stepsTicket, 'steps', 31)).toBe(false)
    workspace.completeRun(run, 'completed', 'finished in background')
    expect(workspace.runOutput.value).toBe('finished in background')
    expect(workspace.running.value).toBe(false)

    const nextTicket = workspace.issueRequest('steps', 31)
    workspace.dispose()
    expect(workspace.acceptRequest(nextTicket, 'steps', 31)).toBe(false)
  })

  it('ignores a running response only after disposal', () => {
    const workspace = createWorkflowWorkspaceState()
    workspace.open('run', 7)
    const run = workspace.beginRun(7)
    workspace.dispose()
    workspace.completeRun(run, 'completed', 'late')
    expect(workspace.runOutput.value).toBe('')
  })

  it('clears prior success when a new attempt starts and reports current failure honestly', () => {
    const workspace = createWorkflowWorkspaceState()
    workspace.open('run', 7)
    const first = workspace.beginRun(7)
    workspace.completeRun(first, 'completed', 'old success')

    const second = workspace.beginRun(7)
    expect(workspace.runStatus.value).toBe('')
    expect(workspace.runOutput.value).toBe('')
    workspace.failRun(second, 'network down')

    expect(workspace.running.value).toBe(false)
    expect(workspace.runError.value).toBe('network down')
    expect(workspace.runStatus.value).toBe('failed')
    expect(workspace.runOutput.value).toBe('')
  })
})

describe('workflow mutation payload', () => {
  it('whitelists writable fields and never leaks edit metadata into create', () => {
    expect(toWorkflowMutationPayload({
      id: 9,
      name: 'Draft',
      description: 'desc',
      definition: '{}',
      model: 'gpt',
      enabled: 1,
      createTime: 'yesterday'
    })).toEqual({ name: 'Draft', description: 'desc', definition: '{}', model: 'gpt', enabled: 1 })
  })

  it('calls add/update with separate whitelisted payloads', async () => {
    const add = vi.fn().mockResolvedValue(undefined)
    const update = vi.fn().mockResolvedValue(undefined)
    const edited = { id: 9, name: 'Edited', createTime: 'old', enabled: 1 }

    await submitWorkflowMutation({ add, update }, edited, 9)
    await submitWorkflowMutation({ add, update }, { ...edited, name: 'New' }, null)

    expect(update).toHaveBeenCalledWith({ id: 9, name: 'Edited', description: undefined, definition: undefined, model: undefined, enabled: 1 })
    expect(add).toHaveBeenCalledWith({ name: 'New', description: undefined, definition: undefined, model: undefined, enabled: 1 })
  })

  it('settles rejected mutations without leaking an unhandled rejection', async () => {
    await expect(settleWorkflowMutation(() => Promise.reject(new Error('denied')))).resolves.toBe(false)
  })
})

describe('immersive dialog controller', () => {
  it('does not unlock body when it never acquired the scroll lock', () => {
    document.body.style.overflow = 'hidden'
    createImmersiveDialogController(() => {}).close()
    expect(document.body.style.overflow).toBe('hidden')
    document.body.style.overflow = ''
  })

  it('locks scroll, traps focus, closes with Escape and restores the opener', () => {
    const opener = document.createElement('button')
    const dialog = document.createElement('div')
    const first = document.createElement('button')
    const last = document.createElement('button')
    document.body.append(opener, dialog)
    dialog.append(first, last)
    opener.focus()
    let closed = false
    const controller = createImmersiveDialogController(() => { closed = true })

    controller.open(dialog)
    expect(document.body.style.overflow).toBe('hidden')
    expect(document.activeElement).toBe(first)
    last.focus()
    controller.keydown(new KeyboardEvent('keydown', { key: 'Tab' }))
    expect(document.activeElement).toBe(first)
    controller.keydown(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(closed).toBe(true)

    controller.close()
    expect(document.body.style.overflow).toBe('')
    expect(document.activeElement).toBe(opener)
    opener.remove(); dialog.remove()
  })
})

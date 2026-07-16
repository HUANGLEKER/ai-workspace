import { describe, expect, it } from 'vitest'
import { createRunWorkspaceState } from '../workspace'

describe('createRunWorkspaceState', () => {
  it('opens a selected agent or team and selects tabs', () => {
    const workspace = createRunWorkspaceState()
    workspace.open('agent', 7)
    workspace.selectTab('output')
    expect(workspace.snapshot.value).toEqual({ open: true, type: 'agent', id: 7, tab: 'output' })
  })

  it('closes an idle workspace and clears the selected target', () => {
    const workspace = createRunWorkspaceState()
    workspace.open('team', 9)
    expect(workspace.close()).toBe('closed')
    expect(workspace.snapshot.value).toEqual({ open: false, type: null, id: null, tab: 'timeline' })
  })

  it('keeps a running task and streaming callbacks in the background', () => {
    const workspace = createRunWorkspaceState()
    workspace.open('agent', 7)
    workspace.start()
    expect(workspace.close()).toBe('background')
    workspace.handlers.onStep({ type: 'tool_call', tool: 'search' })
    workspace.handlers.onAnswer('finished')
    workspace.handlers.onMemory([{ id: 1 }, { id: 2 }])
    workspace.handlers.onDone()
    expect(workspace.snapshot.value).toMatchObject({ open: false, type: 'agent', id: 7 })
    expect(workspace.steps.value).toEqual([
      { type: 'memory', content: '已召回 2 条记忆' },
      { type: 'tool_call', tool: 'search' }
    ])
    expect(workspace.output.value).toBe('finished')
    expect(workspace.running.value).toBe(false)
    workspace.start()
    workspace.handlers.onError('network down')
    expect(workspace.error.value).toBe('network down')
    expect(workspace.running.value).toBe(false)
  })

  it('does not replace the selected target while a background run is active', () => {
    const workspace = createRunWorkspaceState()
    workspace.open('agent', 7)
    workspace.start()
    workspace.close()

    workspace.open('team', 9)

    expect(workspace.snapshot.value).toMatchObject({ open: true, type: 'agent', id: 7 })
  })

  it('clears completed results when switching to another target', () => {
    const workspace = createRunWorkspaceState()
    workspace.open('agent', 7)
    workspace.start()
    workspace.handlers.onAnswer('old result')
    workspace.handlers.onDone()

    workspace.open('team', 9)

    expect(workspace.output.value).toBe('')
    expect(workspace.steps.value).toEqual([])
    expect(workspace.error.value).toBe('')
  })

  it('ignores late callbacks from a failed previous generation', () => {
    const workspace = createRunWorkspaceState()
    workspace.open('agent', 7)
    const run1 = workspace.beginRun()
    const oldHandlers = workspace.handlersFor(run1)
    oldHandlers.onError('failed')

    const run2 = workspace.beginRun()
    const currentHandlers = workspace.handlersFor(run2)
    oldHandlers.onStep({ type: 'late' })
    oldHandlers.onAnswer('late answer')
    oldHandlers.onDone()
    currentHandlers.onStep({ type: 'current' })

    expect(run2).toMatchObject({ type: 'agent', id: 7, generation: 2 })
    expect(workspace.steps.value).toEqual([{ type: 'current' }])
    expect(workspace.output.value).toBe('')
    expect(workspace.running.value).toBe(true)
  })
})

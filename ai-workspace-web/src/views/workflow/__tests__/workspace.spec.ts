import { describe, expect, it } from 'vitest'
import { createWorkflowWorkspaceState } from '../workspace'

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

  it('keeps run results and definition drafts when switching or closing panels', () => {
    const workspace = createWorkflowWorkspaceState()
    workspace.definition.value = '{"nodes":[{"id":"draft"}]}'
    workspace.runOutput.value = 'completed output'
    workspace.runStatus.value = 'completed'
    workspace.runSteps.value = [{ id: 1, runId: 7, nodeId: 'draft', nodeType: 'llm', status: 'SUCCESS' }]

    workspace.open('run', 7)
    workspace.open('approval', 42)
    workspace.close()

    expect(workspace.definition.value).toContain('draft')
    expect(workspace.runOutput.value).toBe('completed output')
    expect(workspace.runStatus.value).toBe('completed')
    expect(workspace.runSteps.value).toEqual([{ id: 1, runId: 7, nodeId: 'draft', nodeType: 'llm', status: 'SUCCESS' }])
  })
})

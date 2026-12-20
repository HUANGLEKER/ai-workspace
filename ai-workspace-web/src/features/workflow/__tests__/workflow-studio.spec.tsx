import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { Node } from '@xyflow/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui'
import { WorkflowInspector } from '../WorkflowInspector'
import { WorkflowSidebar } from '../WorkflowSidebar'
import { WorkflowToolbar } from '../WorkflowToolbar'

function setDesktopMatchMedia(matches: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: (query: string) => ({
      matches,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }),
  })
}

const sampleLlmNode: Node = {
  id: 'llm-1',
  type: 'workflowNode',
  position: { x: 100, y: 100 },
  data: { label: 'LLM 节点', nodeType: 'llm', prompt: '', model: '', maxRetries: 0 },
}

afterEach(() => {
  cleanup()
  setDesktopMatchMedia(false)
})

describe('Workflow Studio v3.0 components', () => {
  it('clears hidden retries when switching to POST', () => {
    setDesktopMatchMedia(true)
    const update = vi.fn()
    render(
      <WorkflowInspector
        selectedNode={{
          ...sampleLlmNode,
          data: { nodeType: 'http', method: 'GET', maxRetries: 2, max_retries: 1 },
        }}
        mobileOpen={false}
        onMobileOpenChange={vi.fn()}
        models={[]}
        knowledgeBases={[]}
        agents={[]}
        onUpdateNodeData={update}
        onDeleteNode={vi.fn()}
      />,
    )
    fireEvent.change(screen.getByLabelText('HTTP 方法'), { target: { value: 'POST' } })
    expect(update).toHaveBeenCalledWith({ method: 'POST', maxRetries: 0, max_retries: undefined })
  })
  it('renders WorkflowInspector docked on desktop (lg+) with w-[320px] and explicit model error retry', () => {
    setDesktopMatchMedia(true)
    const onRetryModels = vi.fn()
    render(
      <WorkflowInspector
        selectedNode={sampleLlmNode}
        mobileOpen={false}
        onMobileOpenChange={vi.fn()}
        models={[]}
        modelsError="模型服务暂不可用"
        onRetryModels={onRetryModels}
        knowledgeBases={[]}
        agents={[]}
        onUpdateNodeData={vi.fn()}
        onDeleteNode={vi.fn()}
      />,
    )

    const aside = screen.getByLabelText('节点属性')
    expect(aside.className).toContain('w-[320px]')
    expect(screen.getByLabelText('节点名称')).toHaveValue('LLM 节点')
    expect(screen.getByText('模型服务暂不可用')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(onRetryModels).toHaveBeenCalledTimes(1)
  })

  it('opens WorkflowInspector in a right-hand Sheet on <lg without duplicate label inputs', () => {
    setDesktopMatchMedia(false)
    render(
      <WorkflowInspector
        selectedNode={sampleLlmNode}
        mobileOpen
        onMobileOpenChange={vi.fn()}
        models={[]}
        knowledgeBases={[]}
        agents={[]}
        onUpdateNodeData={vi.fn()}
        onDeleteNode={vi.fn()}
      />,
    )

    const inputs = screen.getAllByLabelText('节点名称')
    expect(inputs).toHaveLength(1)
    expect(inputs[0]).toHaveValue('LLM 节点')
    expect(screen.queryByRole('complementary', { name: '节点属性' })).toBeNull()
  })

  it('keeps WorkflowToolbar palette chips non-wrapping and preserves + LLM contract', () => {
    const onAddNode = vi.fn()
    render(
      <TooltipProvider>
        <WorkflowToolbar
          wfName="测试流程"
          wfDesc=""
          onWfNameChange={vi.fn()}
          onWfDescChange={vi.fn()}
          sidebarOpen
          onToggleSidebar={vi.fn()}
          onOpenMobileSidebar={vi.fn()}
          hasSelectedNode={false}
          onOpenMobileInspector={vi.fn()}
          onSave={vi.fn()}
          isSaving={false}
          canRun
          onOpenRunDialog={vi.fn()}
          onAddNode={onAddNode}
          nodeCount={2}
          edgeCount={1}
        />
      </TooltipProvider>,
    )

    const llmBtn = screen.getByRole('button', { name: '+ LLM' })
    expect(llmBtn.className).toContain('whitespace-nowrap')
    expect(llmBtn.className).toContain('shrink-0')
    fireEvent.click(llmBtn)
    expect(onAddNode).toHaveBeenCalledWith('llm', 'LLM 节点')
  })

  it('applies w-[228px] and touch/focus-visible delete controls in WorkflowSidebar', () => {
    render(
      <TooltipProvider>
        <WorkflowSidebar
          workflows={[{ id: 1, name: '审批流', description: '含审批节点' }]}
          selectedId={1}
          isLoading={false}
          isError={false}
          desktopOpen
          mobileOpen={false}
          onMobileOpenChange={vi.fn()}
          onRetry={vi.fn()}
          onSelect={vi.fn()}
          onRequestDelete={vi.fn()}
        />
      </TooltipProvider>,
    )

    const aside = screen.getByLabelText('工作流列表')
    expect(aside.className).toContain('w-[228px]')
    const deleteBtn = screen.getByRole('button', { name: '删除工作流 审批流' })
    expect(deleteBtn.className).toContain('group-focus-within:opacity-100')
    expect(deleteBtn.className).toContain('max-lg:opacity-100')
  })
})

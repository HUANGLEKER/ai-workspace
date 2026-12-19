import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { runAgentTeam } from '@/api/agent'
import { TooltipProvider } from '@/components/ui'
import { AgentCardGrid } from '../AgentCardGrid'
import { TeamDebugSheet } from '../TeamDebugSheet'
import { isTeamRunSucceeded } from '../types'

vi.mock('@/api/agent', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/agent')>()
  return {
    ...actual,
    runAgentTeam: vi.fn(),
  }
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('Agent feature modules (v3.0)', () => {
  it('treats team run status FAILED or non-empty errorMsg as unsuccessful', () => {
    expect(isTeamRunSucceeded({ status: 'SUCCESS', runId: 1, output: 'ok', steps: [] })).toBe(true)
    expect(isTeamRunSucceeded({ status: 'SUCCEEDED', runId: 2, output: 'ok', steps: [] })).toBe(
      true,
    )
    expect(
      isTeamRunSucceeded({
        status: 'FAILED',
        errorMsg: 'step budget exceeded',
        runId: 3,
        output: '',
        steps: [],
      }),
    ).toBe(false)
    expect(
      isTeamRunSucceeded({
        status: 'SUCCESS',
        errorMsg: 'member failed',
        runId: 4,
        output: '',
        steps: [],
      }),
    ).toBe(false)
  })

  it('renders outline run CTA, disables run control for disabled agents, and uses neutral resting delete icons', () => {
    const onDebug = vi.fn()
    render(
      <TooltipProvider>
        <AgentCardGrid
          agents={[
            { id: 1, name: '可用助手', model: 'gpt-4o', enabled: 1 },
            { id: 2, name: '停用助手', model: 'gpt-4o-mini', enabled: 0 },
          ]}
          keyword=""
          onKeywordChange={vi.fn()}
          hasSearchQuery={false}
          isLoading={false}
          isError={false}
          onRetry={vi.fn()}
          onCreate={vi.fn()}
          onDebug={onDebug}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
        />
      </TooltipProvider>,
    )

    const runButtons = screen.getAllByRole('button', { name: '运行调试' })
    expect(runButtons).toHaveLength(2)
    expect(runButtons[0]).toBeEnabled()
    expect(runButtons[0].className).not.toContain('bg-primary')
    expect(runButtons[1]).toBeDisabled()

    fireEvent.click(runButtons[0])
    expect(onDebug).toHaveBeenCalledTimes(1)

    const deleteBtn = screen.getByRole('button', { name: '删除 Agent 可用助手' })
    expect(deleteBtn.className).toContain('text-ink-muted')
    expect(deleteBtn.className).toContain('hover:text-danger')
    expect(deleteBtn.className.split(' ')).not.toContain('text-danger')
  })

  it('renders failure alert in TeamDebugSheet when server returns FAILED status', async () => {
    vi.mocked(runAgentTeam).mockResolvedValue({
      status: 'FAILED',
      errorMsg: '成员工具调用超时',
      runId: 99,
      output: '',
      steps: [],
    })

    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    })

    render(
      <QueryClientProvider client={qc}>
        <TeamDebugSheet
          team={{ id: 5, name: '评审小组', routingMode: 'supervisor', config: {} }}
          agentNameMap={new Map()}
          onClose={vi.fn()}
        />
      </QueryClientProvider>,
    )

    fireEvent.change(screen.getByLabelText('协作团队任务指令'), {
      target: { value: '检查发布清单' },
    })
    fireEvent.click(screen.getByRole('button', { name: '执行' }))

    await waitFor(() => {
      expect(screen.getByText('团队执行失败')).toBeInTheDocument()
      expect(screen.getByText('成员工具调用超时')).toBeInTheDocument()
    })
  })
})

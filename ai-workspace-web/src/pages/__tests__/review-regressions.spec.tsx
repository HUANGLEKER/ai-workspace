import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from '@/components/ui'
import { EvalExperimentPage } from '@/pages/evaluation/EvalExperimentPage'
import { KnowledgeDocumentPage } from '@/pages/knowledge/KnowledgeDocumentPage'

const kbMocks = vi.hoisted(() => ({
  listKnowledgeBases: vi.fn(),
  listDocuments: vi.fn(),
  deleteDocument: vi.fn(),
}))

const evalMocks = vi.hoisted(() => ({
  getEvalDatasets: vi.fn(),
  getEvalExperiments: vi.fn(),
  getEvalExperimentReport: vi.fn(),
  runEvalExperiment: vi.fn(),
  compareEvalExperiments: vi.fn(),
}))

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => (
    <a href={to}>{children}</a>
  ),
}))

vi.mock('@/api/kb', () => kbMocks)
vi.mock('@/api/eval', () => evalMocks)
vi.mock('@/api/agent', () => ({ listAgents: vi.fn().mockResolvedValue([]) }))
vi.mock('@/api/prompt', () => ({ listPrompts: vi.fn().mockResolvedValue({ records: [] }) }))
vi.mock('@/api/workflow', () => ({ listWorkflows: vi.fn().mockResolvedValue({ records: [] }) }))

function renderWithQuery(node: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={qc}>{node}</QueryClientProvider>)
}

describe('2026-12-20 review Web regressions', () => {
  afterEach(() => {
    cleanup()
  })

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('R04: KnowledgeDocumentPage reports accepted delete and deleted after document disappears', async () => {
    const successSpy = vi.spyOn(toast, 'success')
    kbMocks.listKnowledgeBases.mockResolvedValue([
      { id: 1, kbName: '测试库', description: '', status: 'ACTIVE', createBy: 1, createTime: '' },
    ])
    kbMocks.listDocuments
      .mockResolvedValueOnce({
        records: [
          {
            id: 10,
            kbId: 1,
            fileName: 'guide.pdf',
            filePath: 'kb/1/guide.pdf',
            fileSize: 1024,
            fileType: 'pdf',
            status: 'PROCESSING',
            createTime: '2026-12-20T00:00:00Z',
          },
        ],
        total: 1,
        page: 1,
        size: 10,
      })
      .mockResolvedValueOnce({
        records: [],
        total: 0,
        page: 1,
        size: 10,
      })
    kbMocks.deleteDocument.mockResolvedValue(undefined)

    renderWithQuery(<KnowledgeDocumentPage />)
    const deleteBtn = await screen.findByRole('button', { name: '删除文档「guide.pdf」' })
    fireEvent.click(deleteBtn)
    const confirmBtn = await screen.findByRole('button', { name: '确认删除' })
    fireEvent.click(confirmBtn)

    await waitFor(() => expect(kbMocks.deleteDocument).toHaveBeenCalled())
    expect(kbMocks.deleteDocument.mock.calls[0][0]).toBe(10)
    await waitFor(() => expect(successSpy).toHaveBeenCalledWith('已受理文档删除，正在后台清理'))
    await waitFor(() => expect(successSpy).toHaveBeenCalledWith('文档已删除'))
  })

  it('R12: EvalExperimentPage filters compare options to SUCCESS and renders TIE/INCONCLUSIVE', async () => {
    evalMocks.getEvalDatasets.mockResolvedValue({
      records: [{ id: 1, name: 'DS1', datasetType: 'rag', description: '', createTime: 1 }],
      total: 1,
      page: 1,
      size: 50,
    })
    evalMocks.getEvalExperiments.mockResolvedValue({
      records: [
        {
          id: 1,
          datasetId: 1,
          targetType: 'rag',
          targetId: 1,
          status: 'RUNNING',
          summary: '{}',
          config: '{}',
          createTime: 1,
        },
        {
          id: 2,
          datasetId: 1,
          targetType: 'rag',
          targetId: 2,
          status: 'SUCCESS',
          summary: '{"total_cases":2,"average_score":0.5}',
          config: '{}',
          createTime: 2,
        },
        {
          id: 3,
          datasetId: 1,
          targetType: 'rag',
          targetId: 3,
          status: 'SUCCESS',
          summary: '{"total_cases":2,"average_score":0.5}',
          config: '{}',
          createTime: 3,
        },
      ],
      total: 3,
      page: 1,
      size: 10,
    })
    evalMocks.compareEvalExperiments
      .mockResolvedValueOnce({
        experimentId: 2,
        baselineExperimentId: 3,
        experimentSummary: {},
        baselineSummary: {},
        scoreDelta: 0,
        latencyDeltaMs: 0,
        tokenDelta: null,
        betterExperimentId: null,
        comparisonOutcome: 'TIE',
      })
      .mockResolvedValueOnce({
        experimentId: 2,
        baselineExperimentId: 3,
        experimentSummary: {},
        baselineSummary: {},
        scoreDelta: null,
        latencyDeltaMs: null,
        tokenDelta: null,
        betterExperimentId: null,
        comparisonOutcome: 'INCONCLUSIVE',
      })

    renderWithQuery(<EvalExperimentPage />)
    const openCompareBtn = await screen.findByRole('button', { name: '对比实验' })
    await waitFor(() => expect(openCompareBtn).not.toBeDisabled())
    fireEvent.click(openCompareBtn)

    const selectA = await screen.findByLabelText(/实验 A/)
    expect(selectA.textContent).not.toContain('实验 #1')
    expect(selectA.textContent).toContain('实验 #2')
    expect(selectA.textContent).toContain('实验 #3')

    const runBtn = screen.getByRole('button', { name: '执行对比' })
    fireEvent.click(runBtn)
    await screen.findByText('平分（得分一致）')

    fireEvent.click(runBtn)
    await screen.findByText('指标缺失，无法判定')
  })
})

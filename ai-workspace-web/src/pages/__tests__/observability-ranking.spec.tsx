import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui'
import { ObservabilityPage } from '../ObservabilityPage'

vi.mock('@/api/observability', () => ({
  getCostSummary: async () => ({ totalCalls: 5, totalTokens: 100, totalCost: 0, avgLatency: 2 }),
  getModelRanking: async () => [
    {
      modelName: 'demo',
      unknownCalls: 4,
      usageUnknownCalls: 1,
      priceUnknownCalls: 3,
      totalTokens: 100,
      totalCalls: 5,
      totalCost: 0,
      avgLatency: 2,
    },
  ],
  pageLLMCallLogs: async () => ({ list: [], total: 0 }),
  listModelPrices: vi.fn(),
  saveModelPrice: vi.fn(),
  pageAuditLogs: vi.fn(),
}))
it('does not count missing pricing as missing usage', async () => {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <TooltipProvider>
        <ObservabilityPage />
      </TooltipProvider>
    </QueryClientProvider>,
  )
  fireEvent.mouseDown(screen.getByRole('tab', { name: '模型排行' }), { button: 0 })
  const row = await screen.findByRole('row', { name: /demo/ })
  expect(within(row).getAllByRole('cell')[2]).toHaveTextContent(/^1$/)
})

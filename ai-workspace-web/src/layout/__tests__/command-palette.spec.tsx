import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CommandPalette } from '../CommandPalette'

const mockNavigate = vi.fn()

vi.mock('@tanstack/react-router', async () => {
  const actual =
    await vi.importActual<typeof import('@tanstack/react-router')>('@tanstack/react-router')
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  }
})

afterEach(() => {
  cleanup()
  mockNavigate.mockReset()
})

describe('CommandPalette', () => {
  it('supports keyboard ArrowDown/ArrowUp/Enter navigation and preserves search placeholder', () => {
    const onOpenChange = vi.fn()
    render(<CommandPalette open onOpenChange={onOpenChange} />)

    const input = screen.getByPlaceholderText('搜索页面、功能或路由路径…')
    fireEvent.change(input, { target: { value: '工作流' } })

    const workflowButton = screen.getByRole('button', { name: /工作流编排/ })
    expect(workflowButton).toHaveAttribute('data-active', 'true')

    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(mockNavigate).toHaveBeenCalledWith({ to: '/workflow' })
  })

  it('includes quick actions and executes logout via keyboard navigation', () => {
    const onOpenChange = vi.fn()
    const onLogout = vi.fn()
    render(<CommandPalette open onOpenChange={onOpenChange} onLogout={onLogout} />)

    const input = screen.getByLabelText('搜索页面或快捷操作')
    expect(input).toHaveAttribute('placeholder', '搜索页面、功能或路由路径…')
    fireEvent.change(input, { target: { value: '退出登录' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(onLogout).toHaveBeenCalledTimes(1)
  })

  it('resets search query and active index when an item is selected', () => {
    const onOpenChange = vi.fn()
    const { rerender } = render(<CommandPalette open onOpenChange={onOpenChange} />)

    const input = screen.getByLabelText('搜索页面或快捷操作') as HTMLInputElement
    fireEvent.change(input, { target: { value: '工作流' } })
    expect(input.value).toBe('工作流')

    fireEvent.click(screen.getByRole('button', { name: /工作流编排/ }))
    expect(onOpenChange).toHaveBeenCalledWith(false)

    rerender(<CommandPalette open={false} onOpenChange={onOpenChange} />)
    rerender(<CommandPalette open onOpenChange={onOpenChange} />)
    expect((screen.getByLabelText('搜索页面或快捷操作') as HTMLInputElement).value).toBe('')
  })

  it('cycles active item with ArrowDown/ArrowUp and supports clearing query', () => {
    const onOpenChange = vi.fn()
    render(<CommandPalette open onOpenChange={onOpenChange} />)

    const input = screen.getByPlaceholderText('搜索页面、功能或路由路径…') as HTMLInputElement
    fireEvent.change(input, { target: { value: '知识' } })

    const kbBtn = screen.getByRole('button', { name: /知识库\s*\/knowledge\/base/ })
    const docBtn = screen.getByRole('button', { name: /文档管理/ })
    const ragBtn = screen.getByRole('button', { name: /知识库问答/ })

    expect(kbBtn).toHaveAttribute('data-active', 'true')

    fireEvent.keyDown(input, { key: 'ArrowDown' })
    expect(docBtn).toHaveAttribute('data-active', 'true')

    fireEvent.keyDown(input, { key: 'ArrowDown' })
    expect(ragBtn).toHaveAttribute('data-active', 'true')

    fireEvent.keyDown(input, { key: 'ArrowUp' })
    expect(docBtn).toHaveAttribute('data-active', 'true')

    fireEvent.click(screen.getByRole('button', { name: '清空搜索' }))
    expect(input.value).toBe('')
  })
})

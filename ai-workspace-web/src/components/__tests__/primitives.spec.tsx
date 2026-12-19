import type { ColumnDef } from '@tanstack/react-table'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MarkdownView } from '../MarkdownView'
import {
  Button,
  ConfirmDialog,
  DataTable,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  FormField,
  InlineAlert,
  Input,
  PromptDialog,
  SegmentedControl,
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  StatStrip,
  StatusBadge,
} from '../ui'

afterEach(() => {
  cleanup()
})

function ControlledDialogHarness() {
  const [open, setOpen] = useState(false)
  return (
    <div>
      <Button type="button" onClick={() => setOpen(true)}>
        新建提示词
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent aria-describedby={undefined}>
          <DialogHeader>
            <DialogTitle>新建提示词</DialogTitle>
          </DialogHeader>
          <Input aria-label="标题" />
        </DialogContent>
      </Dialog>
    </div>
  )
}

function SegmentedControlHarness() {
  const [val, setVal] = useState<'all' | 'fav' | 'recent'>('all')
  return (
    <SegmentedControl
      ariaLabel="会话筛选"
      value={val}
      onValueChange={setVal}
      options={[
        { value: 'all', label: '全部', count: 12 },
        { value: 'fav', label: '已收藏', count: 3 },
        { value: 'recent', label: '最近' },
      ]}
    />
  )
}

describe('Precision Slate UI Primitives', () => {
  it('Button loading state disables button and sets aria-busy', () => {
    const onClick = vi.fn()
    render(
      <Button loading onClick={onClick}>
        保存
      </Button>,
    )
    const btn = screen.getByRole('button', { name: '保存' })
    expect(btn).toBeDisabled()
    expect(btn).toHaveAttribute('aria-busy', 'true')
    fireEvent.click(btn)
    expect(onClick).not.toHaveBeenCalled()
  })

  it('Button destructive variant uses solid AA danger token', () => {
    render(<Button variant="destructive">删除</Button>)
    const btn = screen.getByRole('button', { name: '删除' })
    expect(btn.className).toContain('bg-[var(--c-danger-solid)]')
  })

  it('StatusBadge localizes status codes and renders semantic dot', () => {
    const { rerender } = render(<StatusBadge status="APPROVAL_REQUIRED" />)
    expect(screen.getByText('等待审批')).toBeInTheDocument()

    rerender(<StatusBadge status="UP" />)
    expect(screen.getByText('正常')).toBeInTheDocument()

    rerender(<StatusBadge status="DELETING" />)
    expect(screen.getByText('删除中')).toBeInTheDocument()

    rerender(<StatusBadge status={false} />)
    expect(screen.getByText('已停用')).toBeInTheDocument()
  })

  it('Dialog supports size variants without 560px cap and preserves DialogDescription', () => {
    render(
      <Dialog open onOpenChange={() => {}}>
        <DialogContent size="lg">
          <DialogHeader>
            <DialogTitle>运行详情</DialogTitle>
            <DialogDescription>查看执行步骤和耗时</DialogDescription>
          </DialogHeader>
        </DialogContent>
      </Dialog>,
    )
    const dialog = screen.getByRole('dialog')
    expect(dialog.className).toContain('max-w-2xl')
    expect(dialog.className).not.toContain('560px')
    expect(dialog).toHaveAttribute('aria-describedby')
    expect(screen.getByText('查看执行步骤和耗时')).toBeInTheDocument()
  })

  it('controlled Dialog without DialogTrigger returns focus to trigger on Escape', async () => {
    render(<ControlledDialogHarness />)
    const trigger = screen.getByRole('button', { name: '新建提示词' })
    trigger.focus()
    expect(document.activeElement).toBe(trigger)

    fireEvent.click(trigger)
    const dialog = await screen.findByRole('dialog')
    expect(dialog).toBeInTheDocument()

    fireEvent.keyDown(dialog, { key: 'Escape' })
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      expect(document.activeElement).toBe(trigger)
    })
  })

  it('ConfirmDialog triggers confirm and cancel handlers and omits aria-describedby without description', () => {
    const onConfirm = vi.fn()
    const onOpenChange = vi.fn()
    const { rerender } = render(
      <ConfirmDialog
        open
        onOpenChange={onOpenChange}
        title="确认删除知识库"
        description="删除后无法恢复"
        confirmText="确认删除"
        onConfirm={onConfirm}
      />,
    )
    expect(screen.getByRole('dialog')).toHaveAttribute('aria-describedby')
    fireEvent.click(screen.getByRole('button', { name: '确认删除' }))
    expect(onConfirm).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(onOpenChange).toHaveBeenCalledWith(false)

    rerender(
      <ConfirmDialog
        open
        onOpenChange={onOpenChange}
        title="确认删除知识库"
        onConfirm={onConfirm}
      />,
    )
    expect(screen.getByRole('dialog')).not.toHaveAttribute('aria-describedby')
  })

  it('PromptDialog validates required input, submits trimmed value, and omits aria-describedby without description', () => {
    const onConfirm = vi.fn()
    render(
      <PromptDialog
        open
        onOpenChange={() => {}}
        title="重命名会话"
        label="会话名称"
        defaultValue=""
        onConfirm={onConfirm}
      />,
    )
    expect(screen.getByRole('dialog')).not.toHaveAttribute('aria-describedby')
    fireEvent.click(screen.getByRole('button', { name: '确认' }))
    expect(screen.getByRole('alert')).toHaveTextContent('请输入会话名称')
    expect(onConfirm).not.toHaveBeenCalled()

    fireEvent.change(screen.getByLabelText('会话名称'), { target: { value: '  新标题  ' } })
    fireEvent.click(screen.getByRole('button', { name: '确认' }))
    expect(onConfirm).toHaveBeenCalledWith('新标题')
  })

  it('DataTable renders skeleton loading, error retry, empty state, and aria-sort', () => {
    interface Row {
      id: number
      name: string
    }
    const columns: ColumnDef<Row>[] = [
      { accessorKey: 'id', header: 'ID' },
      { accessorKey: 'name', header: '名称' },
    ]
    const onRetry = vi.fn()

    const { rerender } = render(
      <DataTable columns={columns} data={[]} isLoading skeletonRows={3} />,
    )
    expect(screen.queryByText('正在加载…')).not.toBeInTheDocument()

    rerender(<DataTable columns={columns} data={[]} error="Network Error" onRetry={onRetry} />)
    expect(screen.getByText('网络连接失败，请检查网络后重试')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(onRetry).toHaveBeenCalledTimes(1)

    rerender(
      <DataTable
        columns={columns}
        data={[]}
        emptyTitle="暂无记录"
        emptyDescription="点击上方按钮新建"
      />,
    )
    expect(screen.getByText('暂无记录')).toBeInTheDocument()
    expect(screen.getByText('点击上方按钮新建')).toBeInTheDocument()

    rerender(<DataTable columns={columns} data={[{ id: 1, name: '测试' }]} />)
    const nameHeader = screen.getByRole('columnheader', { name: '名称' })
    expect(nameHeader).toHaveAttribute('aria-sort', 'none')
    fireEvent.click(screen.getByRole('button', { name: '名称' }))
    expect(nameHeader).toHaveAttribute('aria-sort', 'ascending')
  })

  it('DataTable clickable row sets aria-selected and does not hijack Enter on child buttons', () => {
    interface Row {
      id: string
      name: string
    }
    const onRowClick = vi.fn()
    const onDelete = vi.fn()
    const columns: ColumnDef<Row>[] = [
      { accessorKey: 'name', header: '名称' },
      {
        id: 'actions',
        header: '操作',
        cell: ({ row }) => (
          <Button
            type="button"
            size="xs"
            onClick={(e) => {
              e.stopPropagation()
              onDelete(row.original.id)
            }}
          >
            删除
          </Button>
        ),
      },
    ]

    render(
      <DataTable
        columns={columns}
        data={[
          { id: '1', name: '第一条' },
          { id: '2', name: '第二条' },
        ]}
        getRowId={(r) => r.id}
        selectedRowId="1"
        onRowClick={onRowClick}
      />,
    )

    const rows = screen.getAllByRole('row').slice(1)
    expect(rows[0]).toHaveAttribute('aria-selected', 'true')
    expect(rows[1]).toHaveAttribute('aria-selected', 'false')

    const deleteBtn = screen.getAllByRole('button', { name: '删除' })[0]
    fireEvent.keyDown(deleteBtn, { key: 'Enter' })
    expect(onRowClick).not.toHaveBeenCalled()

    fireEvent.keyDown(rows[1], { key: 'Enter' })
    expect(onRowClick).toHaveBeenCalledWith({ id: '2', name: '第二条' })
  })

  it('FormField, Input invalid, InlineAlert, and StatStrip loading behave accessibly', () => {
    render(
      <div>
        <FormField label="模型名称" htmlFor="model-name" required error="不能为空">
          <Input id="model-name" invalid />
        </FormField>
        <InlineAlert variant="warning" title="提示">
          配置自定义地址时需同步填写密钥
        </InlineAlert>
        <StatStrip items={[]} loading skeletonCount={2} />
      </div>,
    )
    expect(screen.getByLabelText('模型名称')).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getAllByRole('alert')).toHaveLength(2)
  })

  it('MarkdownView highlights fenced code blocks and shows localized Chinese copy confirmation', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    })

    const { container } = render(<MarkdownView content={'```ts\nconst x = 1\n```'} />)
    const codeEl = container.querySelector('code.hljs.language-ts')
    expect(codeEl).not.toBeNull()
    expect(codeEl?.querySelector('.hljs-keyword')).not.toBeNull()

    const copyBtn = screen.getByRole('button', { name: '复制代码' })
    expect(copyBtn).toHaveTextContent('复制')
    fireEvent.click(copyBtn)

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith('const x = 1\n')
      expect(copyBtn).toHaveTextContent('已复制')
    })
  })

  it('MarkdownView places streaming caret inline inside prose via CARET_SENTINEL', () => {
    const { container, rerender } = render(<MarkdownView content="正在生成回答" caret="blink" />)
    const paragraph = container.querySelector('p')
    expect(paragraph).not.toBeNull()
    const caret = paragraph?.querySelector('span.streaming-caret.streaming-caret--blink')
    expect(caret).not.toBeNull()
    expect(caret).toHaveAttribute('aria-hidden', 'true')
    expect(paragraph?.textContent).toBe('正在生成回答')

    rerender(<MarkdownView content={'```ts\nconst a = 1\n```'} caret="fade" />)
    expect(container.querySelector('code.hljs.language-ts')).not.toBeNull()
    expect(container.querySelector('span.streaming-caret.streaming-caret--fade')).not.toBeNull()
  })

  it('SegmentedControl supports radiogroup semantics, counts, clicks, and arrow keys', () => {
    render(<SegmentedControlHarness />)
    const group = screen.getByRole('radiogroup', { name: '会话筛选' })
    expect(group).toBeInTheDocument()

    const radios = screen.getAllByRole('radio')
    expect(radios).toHaveLength(3)
    expect(radios[0]).toHaveAttribute('aria-checked', 'true')
    expect(radios[0]).toHaveTextContent('全部12')
    expect(radios[0]?.querySelector('[data-selection]')).toHaveAttribute('aria-hidden', 'true')
    expect(radios[1]).toHaveAttribute('aria-checked', 'false')

    fireEvent.click(radios[1])
    expect(radios[1]?.querySelector('[data-selection]')).toBeInTheDocument()
    expect(group.querySelectorAll('[data-selection]')).toHaveLength(1)
    expect(radios[1]).toHaveAttribute('aria-checked', 'true')

    fireEvent.keyDown(radios[1], { key: 'ArrowRight' })
    expect(radios[2]).toHaveAttribute('aria-checked', 'true')
    expect(document.activeElement).toBe(radios[2])

    fireEvent.keyDown(radios[2], { key: 'Home' })
    expect(radios[0]).toHaveAttribute('aria-checked', 'true')
  })

  it('StatusBadge enforces whitespace-nowrap and shrink-0', () => {
    render(<StatusBadge status="PENDING" label="限流中" />)
    const badge = screen.getByText('限流中')
    expect(badge.className).toContain('whitespace-nowrap')
    expect(badge.className).toContain('shrink-0')
  })

  it('StatStrip adapts desktop grid columns to item count', () => {
    const mk = (n: number) =>
      Array.from({ length: n }, (_, i) => ({ key: `k-${i}`, label: `指标 ${i + 1}`, value: i }))

    const { container, rerender } = render(<StatStrip items={mk(1)} />)
    expect(container.firstElementChild?.className).toContain('grid-cols-1')
    expect(container.firstElementChild?.className).not.toContain('lg:grid-cols-4')

    rerender(<StatStrip items={mk(2)} />)
    expect(container.firstElementChild?.className).toContain('sm:grid-cols-2')
    expect(container.firstElementChild?.className).not.toContain('lg:grid-cols-4')

    rerender(<StatStrip items={mk(3)} />)
    expect(container.firstElementChild?.className).toContain('sm:grid-cols-3')
    expect(container.firstElementChild?.className).not.toContain('lg:grid-cols-4')

    rerender(<StatStrip items={mk(4)} />)
    expect(container.firstElementChild?.className).toContain('lg:grid-cols-4')
  })

  it('DialogContent supports showClose={false}, preventOutsideClose, and Sheet entrance animation', () => {
    const onOpenChange = vi.fn()
    render(
      <Dialog open onOpenChange={onOpenChange}>
        <DialogContent showClose={false} preventOutsideClose aria-describedby={undefined}>
          <DialogHeader>
            <DialogTitle>修改初始密码</DialogTitle>
          </DialogHeader>
        </DialogContent>
      </Dialog>,
    )
    const dialog = screen.getByRole('dialog')
    expect(dialog.className).toContain('ui-dialog-enter')
    expect(screen.queryByRole('button', { name: '关闭弹窗' })).not.toBeInTheDocument()

    fireEvent.keyDown(dialog, { key: 'Escape' })
    expect(onOpenChange).not.toHaveBeenCalled()

    cleanup()
    render(
      <Sheet open onOpenChange={() => {}}>
        <SheetContent side="left" aria-describedby={undefined}>
          <SheetHeader>
            <SheetTitle>导航菜单</SheetTitle>
          </SheetHeader>
        </SheetContent>
      </Sheet>,
    )
    expect(screen.getByRole('dialog').className).toContain('ui-sheet-enter-left')
  })
})

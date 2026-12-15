import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MessageSquareText } from 'lucide-react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ConversationComposer,
  ConversationHeader,
  type ConversationMessage,
  MessageThread,
  RagCitationInspector,
  SessionSidebar,
} from '../index'

afterEach(() => {
  cleanup()
})

describe('Shared Conversation Workspace Primitives', () => {
  it('SessionSidebar groups pinned sessions, filters by search, and exposes accessible row actions', () => {
    const onSelect = vi.fn()
    const onRename = vi.fn()
    const onDelete = vi.fn()

    render(
      <SessionSidebar
        sessions={[
          { id: 1, title: '架构评审', pinned: true, favorite: true },
          { id: 2, title: '接口排查', pinned: false, favorite: false },
        ]}
        activeSessionId={1}
        newButtonLabel="新建对话"
        untitledLabel="未命名对话"
        emptyTitle="暂无对话"
        drawerTitle="对话列表"
        desktopOpen
        mobileOpen={false}
        onMobileOpenChange={() => {}}
        onCreate={() => {}}
        onSelect={onSelect}
        onTogglePin={() => {}}
        onToggleFavorite={() => {}}
        onRenameRequest={onRename}
        onDeleteRequest={onDelete}
      />,
    )

    expect(screen.getByText('已置顶')).toBeInTheDocument()
    expect(screen.getByText('全部对话')).toBeInTheDocument()

    const search = screen.getByLabelText('搜索会话')
    fireEvent.change(search, { target: { value: '接口' } })
    expect(screen.queryByText('架构评审')).not.toBeInTheDocument()
    expect(screen.getByText('接口排查')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '重命名会话' }))
    expect(onRename).toHaveBeenCalledWith(expect.objectContaining({ id: 2 }))

    fireEvent.click(screen.getByRole('button', { name: '删除会话' }))
    expect(onDelete).toHaveBeenCalledWith(expect.objectContaining({ id: 2 }))
  })

  it('ConversationHeader locks bound model on active session and allows selection on new session', () => {
    const onModelChange = vi.fn()
    const { rerender } = render(
      <ConversationHeader
        title="新对话"
        hasActiveSession={false}
        newSessionModel=""
        onNewSessionModelChange={onModelChange}
        models={[{ modelName: 'gpt-4o-mini', provider: 'openai', enabled: 1 }]}
        desktopSidebarOpen
        onToggleDesktopSidebar={() => {}}
        onOpenMobileSidebar={() => {}}
      />,
    )

    const select = screen.getByLabelText('选择模型')
    fireEvent.change(select, { target: { value: 'gpt-4o-mini' } })
    expect(onModelChange).toHaveBeenCalledWith('gpt-4o-mini')

    rerender(
      <ConversationHeader
        title="已有会话"
        hasActiveSession
        boundModelName="gpt-4o-mini"
        newSessionModel=""
        onNewSessionModelChange={onModelChange}
        models={[{ modelName: 'gpt-4o-mini', provider: 'openai', enabled: 1 }]}
        desktopSidebarOpen
        onToggleDesktopSidebar={() => {}}
        onOpenMobileSidebar={() => {}}
      />,
    )

    expect(screen.queryByLabelText('选择模型')).not.toBeInTheDocument()
    expect(screen.getByText('绑定模型：gpt-4o-mini')).toBeInTheDocument()
  })

  it('MessageThread shows null token usage as 未采集, enforces replyToMessageId regeneration guard, and triggers citation inspection', () => {
    const onInspectSource = vi.fn()
    const onRegenerate = vi.fn()
    const messages: ConversationMessage[] = [
      { id: 10, role: 'user', content: 'RAG 架构如何保证溯源？' },
      {
        id: 11,
        role: 'assistant',
        replyToMessageId: 10,
        content: '通过保留页码与原文偏移量实现溯源。',
        usage: { promptTokens: null, completionTokens: null, totalTokens: null },
        sources: [
          {
            document_id: 'doc-1',
            file_name: 'architecture.pdf',
            content: '原始切片文本',
            quote: '通过保留页码与偏移量溯源',
            score: 0.91,
            page_no: 12,
            cited: true,
          },
        ],
      },
      {
        id: 12,
        role: 'assistant',
        replyToMessageId: null,
        content: '历史遗留回答（无关联提问 ID）。',
        tokenCount: 256,
      },
    ]

    render(
      <MessageThread
        messages={messages}
        loadingHistory={false}
        streaming={false}
        emptyIcon={<MessageSquareText className="h-5 w-5" />}
        emptyTitle="开始对话"
        emptyDescription="描述"
        starterPrompts={[]}
        onSelectStarter={() => {}}
        onRegenerate={onRegenerate}
        onDeleteMessage={() => {}}
        onInspectSource={onInspectSource}
      />,
    )

    expect(screen.getByText('Tokens: 未采集')).toBeInTheDocument()
    expect(screen.getByText('Tokens: 256')).toBeInTheDocument()

    // First assistant message has valid replyToMessageId -> enabled regenerate button
    const enabledRegen = screen.getByRole('button', { name: '重新生成此回答' })
    expect(enabledRegen).not.toBeDisabled()
    fireEvent.click(enabledRegen)
    expect(onRegenerate).toHaveBeenCalledWith(1)

    // Second assistant message lacks replyToMessageId -> disabled regenerate button
    const disabledRegen = screen.getByRole('button', { name: '缺少关联原问题，无法重新生成' })
    expect(disabledRegen).toBeDisabled()

    // Clicking flat citation chip opens inspector for that message/source
    fireEvent.click(screen.getByText('architecture.pdf'))
    expect(onInspectSource).toHaveBeenCalledWith(1, 0)
  })

  it('RagCitationInspector preserves all provenance metadata fields', () => {
    render(
      <RagCitationInspector
        sources={[
          {
            document_id: 'doc-42',
            chunk_id: 'chunk-7',
            file_name: 'ops-handbook.xlsx',
            content: '备用内容',
            quote: '生产环境阈值设为 500ms',
            score: 0.88,
            rerank_score: 0.95,
            source_kind: 'table',
            page_no: 4,
            sheet_name: 'SLA指标',
            section_title: '延迟规范',
            start_offset: 120,
            end_offset: 245,
            cited: true,
            entities: ['API网关', 'SLA'],
            relations: [{ source: 'API网关', relation: '约束', target: 'SLA' }],
          },
        ]}
        highlightedIndex={0}
        desktopOpen
        mobileOpen={false}
        onCloseDesktop={() => {}}
        onMobileOpenChange={() => {}}
      />,
    )

    expect(screen.getByText('ops-handbook.xlsx')).toBeInTheDocument()
    expect(screen.getByText('已引用')).toBeInTheDocument()
    expect(screen.getByText('table')).toBeInTheDocument()
    expect(screen.getByText('第 4 页')).toBeInTheDocument()
    expect(screen.getByText('Sheet: SLA指标')).toBeInTheDocument()
    expect(screen.getByText('延迟规范')).toBeInTheDocument()
    expect(screen.getByText('offset 120–245')).toBeInTheDocument()
    expect(screen.getByText('生产环境阈值设为 500ms')).toBeInTheDocument()
    expect(screen.getByText('API网关')).toBeInTheDocument()
    expect(screen.getByText('SLA')).toBeInTheDocument()
    expect(screen.getByText('· API网关 — 约束 → SLA')).toBeInTheDocument()
  })

  it('ConversationComposer submits on Enter and shows Stop button while streaming', () => {
    const onSend = vi.fn()
    const onStop = vi.fn()

    const { rerender } = render(
      <ConversationComposer
        value="测试提问"
        onChange={() => {}}
        onSend={onSend}
        onStop={onStop}
        streaming={false}
        placeholder="输入消息"
        submitLabel="发送"
      />,
    )

    const textarea = screen.getByPlaceholderText('输入消息')
    fireEvent.keyDown(textarea, { key: 'Enter', shiftKey: false })
    expect(onSend).toHaveBeenCalledTimes(1)

    rerender(
      <ConversationComposer
        value=""
        onChange={() => {}}
        onSend={onSend}
        onStop={onStop}
        streaming
        placeholder="输入消息"
        submitLabel="发送"
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: '停止生成' }))
    expect(onStop).toHaveBeenCalledTimes(1)
  })

  it('exposes touch/mobile session actions and uses text-primary-text for dark-mode contrast', () => {
    render(
      <SessionSidebar
        sessions={[{ id: 1, title: '置顶会话', pinned: true, favorite: false }]}
        activeSessionId={1}
        newButtonLabel="新建对话"
        untitledLabel="未命名对话"
        emptyTitle="暂无对话"
        drawerTitle="对话列表"
        desktopOpen
        mobileOpen={false}
        onMobileOpenChange={() => {}}
        onCreate={() => {}}
        onSelect={() => {}}
        onTogglePin={() => {}}
        onToggleFavorite={() => {}}
        onRenameRequest={() => {}}
        onDeleteRequest={() => {}}
      />,
    )

    const unpinBtn = screen.getByRole('button', { name: '取消置顶' })
    expect(unpinBtn.className.split(/\s+/)).toContain('text-primary-text')
    expect(unpinBtn.className.split(/\s+/)).not.toContain('text-primary')

    const actionsContainer = unpinBtn.parentElement
    expect(actionsContainer?.className).toContain('max-lg:pointer-events-auto')
    expect(actionsContainer?.className).toContain('max-lg:opacity-100')
    expect(actionsContainer?.className).toContain('[@media(hover:none)]:pointer-events-auto')
    expect(actionsContainer?.className).toContain('[@media(hover:none)]:opacity-100')
  })

  it('uses text-primary-text on citation expand toggle and memory icon, focusable token tooltip, and full-opacity placeholder', () => {
    const longQuote = '长摘录内容。'.repeat(50)
    const { container: inspectorContainer } = render(
      <RagCitationInspector
        sources={[
          {
            document_id: 'doc-long',
            file_name: 'long-doc.pdf',
            content: longQuote,
            quote: longQuote,
            score: 0.9,
          },
        ]}
        highlightedIndex={0}
        desktopOpen
        mobileOpen={false}
        onCloseDesktop={() => {}}
        onMobileOpenChange={() => {}}
      />,
    )

    const expandBtn = screen.getByRole('button', { name: '展开全部' })
    expect(expandBtn.className.split(/\s+/)).toContain('text-primary-text')
    expect(inspectorContainer.innerHTML).not.toMatch(/[\s"]text-primary[\s"]/)

    const { container: threadContainer } = render(
      <MessageThread
        messages={[
          {
            id: 21,
            role: 'assistant',
            content: '已结合记忆生成回答。',
            usage: { promptTokens: 100, completionTokens: 50, totalTokens: 150 },
          },
        ]}
        memories={[{ memoryId: 1, title: '偏好设置', content: '使用中文回答' }]}
        loadingHistory={false}
        streaming={false}
        emptyIcon={<MessageSquareText className="h-5 w-5" />}
        emptyTitle="开始对话"
        emptyDescription="描述"
        starterPrompts={[]}
        onSelectStarter={() => {}}
        onRegenerate={() => {}}
        onDeleteMessage={() => {}}
      />,
    )

    const tokenBadge = screen.getByRole('button', { name: 'Tokens: 150' })
    expect(tokenBadge).toBeInTheDocument()
    expect(threadContainer.querySelector('svg.text-primary-text')).not.toBeNull()
    expect(threadContainer.innerHTML).not.toMatch(/[\s"]text-primary[\s"]/)

    render(
      <ConversationComposer
        value=""
        onChange={() => {}}
        onSend={() => {}}
        onStop={() => {}}
        streaming={false}
        placeholder="输入对话内容"
        submitLabel="发送"
      />,
    )
    const textarea = screen.getByPlaceholderText('输入对话内容')
    expect(textarea.className).toContain('placeholder:text-ink-muted')
    expect(textarea.className).not.toContain('placeholder:text-ink-muted/75')
  })
})

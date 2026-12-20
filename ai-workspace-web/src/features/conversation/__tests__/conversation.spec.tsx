import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react'
import { MessageSquareText } from 'lucide-react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { resetUserScope } from '@/stores/userScope'
import {
  ConversationComposer,
  ConversationHeader,
  type ConversationMessage,
  type ConversationSessionItem,
  MessageThread,
  RagCitationInspector,
  SessionSidebar,
  useConversationWorkspace,
} from '../index'

const toastErrorSpy = vi.fn()
const toastSuccessSpy = vi.fn()

vi.mock('@/components/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/ui')>()
  return {
    ...actual,
    toast: {
      ...actual.toast,
      error: (...args: unknown[]) => toastErrorSpy(...args),
      success: (...args: unknown[]) => toastSuccessSpy(...args),
    },
  }
})

afterEach(() => {
  cleanup()
  toastErrorSpy.mockReset()
  toastSuccessSpy.mockReset()
})

function createQueryWrapper() {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  })
  // biome-ignore lint/correctness/noComponentHookFactories: test helper creates an isolated QueryClient wrapper per render
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>
  }
}

describe('Shared Conversation Workspace Primitives', () => {
  it('SessionSidebar groups pinned sessions, filters by favorite SegmentedControl & search, and exposes accessible row actions', () => {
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

    // SegmentedControl filters favorites cleanly
    const favRadio = screen.getByRole('radio', { name: /已收藏/ })
    fireEvent.click(favRadio)
    expect(screen.getByText('架构评审')).toBeInTheDocument()
    expect(screen.queryByText('接口排查')).not.toBeInTheDocument()

    const allRadio = screen.getByRole('radio', { name: /全部/ })
    fireEvent.click(allRadio)
    expect(screen.getByText('接口排查')).toBeInTheDocument()

    const search = screen.getByLabelText('搜索会话')
    fireEvent.change(search, { target: { value: '接口' } })
    expect(screen.queryByText('架构评审')).not.toBeInTheDocument()
    expect(screen.getByText('接口排查')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '重命名会话' }))
    expect(onRename).toHaveBeenCalledWith(expect.objectContaining({ id: 2 }))

    fireEvent.click(screen.getByRole('button', { name: '删除会话' }))
    expect(onDelete).toHaveBeenCalledWith(expect.objectContaining({ id: 2 }))
  })

  it('SessionSidebar shows empty favorite state when switching to 已收藏 with no favorited sessions', () => {
    render(
      <SessionSidebar
        sessions={[{ id: 2, title: '普通会话', pinned: false, favorite: false }]}
        activeSessionId={2}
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

    fireEvent.click(screen.getByRole('radio', { name: /已收藏/ }))
    expect(screen.getByText('暂无收藏会话')).toBeInTheDocument()
  })

  it('ConversationHeader locks bound model on active session, allows selection on new session, and uses PanelLeft mobile toggle label', () => {
    const onModelChange = vi.fn()
    const onOpenMobile = vi.fn()
    const { rerender } = render(
      <ConversationHeader
        title="新对话"
        hasActiveSession={false}
        newSessionModel=""
        onNewSessionModelChange={onModelChange}
        models={[{ modelName: 'gpt-4o-mini', provider: 'openai', enabled: 1 }]}
        desktopSidebarOpen
        mobileSidebarOpen={false}
        onToggleDesktopSidebar={() => {}}
        onOpenMobileSidebar={onOpenMobile}
      />,
    )

    const mobileToggle = screen.getByRole('button', { name: '展开会话列表' })
    fireEvent.click(mobileToggle)
    expect(onOpenMobile).toHaveBeenCalledTimes(1)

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
        mobileSidebarOpen
        onToggleDesktopSidebar={() => {}}
        onOpenMobileSidebar={onOpenMobile}
      />,
    )

    expect(screen.queryByLabelText('选择模型')).not.toBeInTheDocument()
    expect(screen.getByText('绑定模型：gpt-4o-mini')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: '收起会话列表' }).length).toBeGreaterThanOrEqual(2)
  })

  it('MessageThread steps on bg-canvas, shows 未采集 for null tokens, preserves Sheet filenames in citation pills, and enforces replyToMessageId regeneration guard', () => {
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
          {
            document_id: 'doc-2',
            file_name: 'nginx-streaming-tuning.xlsx',
            content: '表格切片',
            quote: 'proxy_buffering off',
            score: 0.89,
            sheet_name: 'Gateway_Proxy_Params',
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

    const { container } = render(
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

    // Reading surface steps to bg-canvas with pb-8 breathing room
    expect(container.firstElementChild?.className).toContain('bg-canvas')
    expect(screen.getByTestId('message-thread-scroll').className).toContain('pb-8')

    expect(screen.getByText('Tokens: 未采集')).toBeInTheDocument()
    expect(screen.getByText('Tokens: 256')).toBeInTheDocument()

    // Sheet citation pill preserves both filename and Sheet location
    expect(screen.getByText('nginx-streaming-tuning.xlsx')).toBeInTheDocument()
    expect(screen.getByText('· Sheet: Gateway_Proxy_Params')).toBeInTheDocument()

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

  it('MessageThread stops auto-scrolling when user scrolls up during streaming and shows 回到底部 button', () => {
    const baseMessages: ConversationMessage[] = [
      { id: 1, role: 'user', content: '请解释流式滚动策略' },
      { id: 2, role: 'assistant', content: '第一段内容' },
    ]

    const { rerender } = render(
      <MessageThread
        messages={baseMessages}
        loadingHistory={false}
        streaming
        emptyIcon={<MessageSquareText className="h-5 w-5" />}
        emptyTitle="开始对话"
        emptyDescription="描述"
        starterPrompts={[]}
        onSelectStarter={() => {}}
        onRegenerate={() => {}}
        onDeleteMessage={() => {}}
      />,
    )

    const scroller = screen.getByTestId('message-thread-scroll')
    const scrollToSpy = vi.fn()
    scroller.scrollTo = scrollToSpy
    Object.defineProperty(scroller, 'scrollHeight', { value: 1200, configurable: true })
    Object.defineProperty(scroller, 'clientHeight', { value: 400, configurable: true })
    Object.defineProperty(scroller, 'scrollTop', { value: 780, writable: true, configurable: true })

    // Near bottom -> streaming update auto-scrolls instantly ('auto')
    rerender(
      <MessageThread
        messages={[
          baseMessages[0],
          { id: 2, role: 'assistant', content: '第一段内容 + 第二段流式追加' },
        ]}
        loadingHistory={false}
        streaming
        emptyIcon={<MessageSquareText className="h-5 w-5" />}
        emptyTitle="开始对话"
        emptyDescription="描述"
        starterPrompts={[]}
        onSelectStarter={() => {}}
        onRegenerate={() => {}}
        onDeleteMessage={() => {}}
      />,
    )
    expect(scrollToSpy).toHaveBeenCalledWith({ top: 1200, behavior: 'auto' })

    // User scrolls up (> 96px from bottom) -> stop hijacking & show 回到底部 button
    scrollToSpy.mockClear()
    scroller.scrollTop = 200
    fireEvent.scroll(scroller)

    const backToBottomBtn = screen.getByRole('button', { name: '回到底部' })
    expect(backToBottomBtn).toBeInTheDocument()

    // New streaming chunk arrives while scrolled up -> MUST NOT drag user down
    rerender(
      <MessageThread
        messages={[
          baseMessages[0],
          { id: 2, role: 'assistant', content: '第一段内容 + 第二段流式追加 + 第三段' },
        ]}
        loadingHistory={false}
        streaming
        emptyIcon={<MessageSquareText className="h-5 w-5" />}
        emptyTitle="开始对话"
        emptyDescription="描述"
        starterPrompts={[]}
        onSelectStarter={() => {}}
        onRegenerate={() => {}}
        onDeleteMessage={() => {}}
      />,
    )
    expect(scrollToSpy).not.toHaveBeenCalled()

    // Clicking 回到底部 scrolls down and hides floating button
    fireEvent.click(backToBottomBtn)
    expect(scrollToSpy).toHaveBeenCalledWith({ top: 1200, behavior: 'smooth' })
    expect(screen.queryByRole('button', { name: '回到底部' })).not.toBeInTheDocument()
  })

  it('RagCitationInspector preserves all provenance metadata in a single monospaced line and uses ASCII -> for relations', () => {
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

    expect(screen.getByText('[1]')).toBeInTheDocument()
    expect(screen.getByText('ops-handbook.xlsx')).toBeInTheDocument()
    expect(screen.getByText('已引用')).toBeInTheDocument()
    expect(
      screen.getByText('table · 第 4 页 · Sheet: SLA指标 · 偏移 120-245 · 延迟规范 · 精排 0.95'),
    ).toBeInTheDocument()
    expect(screen.getByText('生产环境阈值设为 500ms')).toBeInTheDocument()
    expect(screen.getByText('API网关')).toBeInTheDocument()
    expect(screen.getByText('SLA')).toBeInTheDocument()

    const relationEl = screen.getByText('API网关 -> 约束 -> SLA')
    expect(relationEl).toBeInTheDocument()
    expect(relationEl.textContent).not.toContain('—')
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

  it('SessionSidebar eliminates hover layout jump with absolute overlay actions and exposes mobile overflow menu', () => {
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
    expect(actionsContainer?.className).toContain('absolute')
    expect(actionsContainer?.className).not.toContain('max-w-0')
    expect(actionsContainer?.className).toContain('group-hover:opacity-100')
    expect(actionsContainer?.className).toContain('group-focus-within:opacity-100')
    expect(actionsContainer?.className).toContain('[@media(hover:none)]:opacity-100')
    // Active row desktop overlay uses an opaque dark-mode surface mix so underlying title never bleeds through
    expect(actionsContainer?.className).toContain(
      'dark:bg-[color-mix(in_srgb,var(--c-primary)_15%,var(--c-surface))]',
    )

    // Mobile overflow trigger exists so mobile drawer titles are never crushed by 4 inline buttons
    expect(screen.getByRole('button', { name: '更多会话操作' })).toBeInTheDocument()
  })

  it('uses text-primary-text on citation expand toggle and memory icon, semantic span[tabIndex=0] for token tooltip, and full-opacity placeholder', () => {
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

    const tokenBadge = screen.getByText('Tokens: 150')
    expect(tokenBadge.tagName).toBe('SPAN')
    expect(tokenBadge).toHaveAttribute('tabindex', '0')
    expect(screen.queryByRole('button', { name: 'Tokens: 150' })).not.toBeInTheDocument()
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

describe('useConversationWorkspace SSE & toast invariants', () => {
  it.each(['select', 'reset', 'logout', 'unmount', 'options'])(
    'guards delayed creation on %s',
    async (action) => {
      const sessions: ConversationSessionItem[] = [
        { id: 100, title: '已有会话', modelName: 'gpt-4o', pinned: false, favorite: false },
      ]
      const deleteMessage = vi.fn().mockRejectedValueOnce(new Error('后端已报错'))
      let resolve!: (session: ConversationSessionItem) => void
      const createSession = () =>
        new Promise<ConversationSessionItem>((done) => {
          resolve = done
        })
      const streamTurn = vi.fn().mockResolvedValue(undefined)
      const changed = vi.fn().mockResolvedValue(undefined)
      let switched = false
      const { result, rerender, unmount } = renderHook(
        () =>
          useConversationWorkspace({
            sessions,
            sessionsQueryKey: ['test', 'sessions'],
            defaultSessionTitle: '新对话',
            historyErrorFallback: '加载失败',
            sessionDeletedMessage: '已删除',
            promptSavedMessage: '已保存',
            listMessages: vi.fn().mockResolvedValue([]),
            createSession,
            deleteSession: vi.fn().mockResolvedValue(undefined),
            renameSession: vi.fn().mockResolvedValue(undefined),
            updatePreferences: vi.fn().mockResolvedValue(undefined),
            updatePrompt: vi.fn().mockResolvedValue(undefined),
            deleteMessage,
            streamTurn: switched ? changed : streamTurn,
          }),
        { wrapper: createQueryWrapper() },
      )

      act(() => result.current.setInput('test'))
      let send!: Promise<void>
      act(() => {
        send = result.current.handleSend()
      })
      if (action === 'select')
        await act(async () => {
          await result.current.selectSession(sessions[0])
        })
      if (action === 'reset') act(() => result.current.resetWorkspace())
      if (action === 'logout')
        act(() => {
          resetUserScope()
        })
      if (action === 'unmount') unmount()
      if (action === 'options') {
        switched = true
        rerender()
      }
      await act(async () => {
        resolve({ ...sessions[0], id: 101 })
        await send
      })
      expect(changed).not.toHaveBeenCalled()
      expect(streamTurn).toHaveBeenCalledTimes(action === 'options' ? 1 : 0)
      if (action === 'select') expect(result.current.activeSessionId).toBe(100)
    },
  )

  it('binds message_ids, preserves partial responses on stream error, and avoids duplicate error toasts on Axios failures', async () => {
    const sessions: ConversationSessionItem[] = [
      { id: 100, title: '已有会话', modelName: 'gpt-4o', pinned: false, favorite: false },
    ]
    const deleteMessage = vi.fn().mockRejectedValueOnce(new Error('后端已报错'))
    const createSession = vi.fn().mockRejectedValueOnce(new Error('创建失败'))
    const streamTurn = vi.fn(async ({ callbacks }) => {
      callbacks.onChunk('部分回答内容')
      callbacks.onMessageIds({ userId: 501, assistantId: 502 })
      callbacks.onError('上游超时')
    })

    const { result } = renderHook(
      () =>
        useConversationWorkspace({
          sessions,
          sessionsQueryKey: ['test', 'sessions'],
          defaultSessionTitle: '新对话',
          historyErrorFallback: '加载失败',
          sessionDeletedMessage: '已删除',
          promptSavedMessage: '已保存',
          listMessages: vi.fn().mockResolvedValue([]),
          createSession,
          deleteSession: vi.fn().mockResolvedValue(undefined),
          renameSession: vi.fn().mockResolvedValue(undefined),
          updatePreferences: vi.fn().mockResolvedValue(undefined),
          updatePrompt: vi.fn().mockResolvedValue(undefined),
          deleteMessage,
          streamTurn,
        }),
      { wrapper: createQueryWrapper() },
    )

    // Failed createSession on first send restores input and does NOT double-toast (Axios already toasts)
    act(() => {
      result.current.setInput('首次提问')
    })
    await act(async () => {
      await result.current.handleSend()
    })
    expect(createSession).toHaveBeenCalledTimes(1)
    expect(result.current.input).toBe('首次提问')
    expect(toastErrorSpy).not.toHaveBeenCalled()

    // Select existing session and send a turn that streams partial output then errors
    await act(async () => {
      await result.current.selectSession(sessions[0])
    })
    act(() => {
      result.current.setInput('继续提问')
    })
    await act(async () => {
      await result.current.handleSend()
    })

    expect(streamTurn).toHaveBeenCalledWith(
      expect.objectContaining({ sessionId: 100, boundModel: 'gpt-4o' }),
    )
    expect(result.current.messages).toHaveLength(2)
    expect(result.current.messages[0]).toMatchObject({ id: 501, role: 'user', content: '继续提问' })
    expect(result.current.messages[1]).toMatchObject({
      id: 502,
      replyToMessageId: 501,
      role: 'assistant',
      content: '部分回答内容',
    })
    // SSE stream error toasts once via onError
    expect(toastErrorSpy).toHaveBeenCalledTimes(1)
    expect(toastErrorSpy).toHaveBeenCalledWith('上游超时')

    // Failed deleteMessage does NOT remove message locally and does NOT fire duplicate toast
    toastErrorSpy.mockClear()
    act(() => {
      result.current.setDeleteMessageId(502)
    })
    act(() => {
      result.current.handleConfirmDeleteMessage()
    })
    await waitFor(() => expect(deleteMessage).toHaveBeenCalledWith(100, 502))
    expect(result.current.messages).toHaveLength(2)
    expect(toastErrorSpy).not.toHaveBeenCalled()
  })

  it('reloads authoritative history when regenerate fails before message_ids and clears usage on incomplete second round', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    )
    const sessions = [
      { id: 100, title: '主会话', modelName: 'gpt-4o', pinned: false, favorite: false },
    ]
    const listMessages = vi
      .fn()
      .mockResolvedValueOnce([
        { id: 10, role: 'user', content: '原问题' },
        { id: 11, role: 'assistant', replyToMessageId: 10, content: '旧回答' },
      ])
      .mockResolvedValueOnce([
        { id: 10, role: 'user', content: '原问题' },
        { id: 11, role: 'assistant', replyToMessageId: 10, content: '旧回答' },
      ])
    const streamTurn = vi.fn(async ({ callbacks }) => {
      callbacks.onUsageRound({ round: 1, status: 'started' })
      callbacks.onUsage({ promptTokens: 9, completionTokens: 2, totalTokens: 11 }, 1)
      callbacks.onUsageRound({ round: 2, status: 'started' })
      callbacks.onChunk('部分重写')
      callbacks.onError('第二轮中断')
    })

    const { result } = renderHook(
      () =>
        useConversationWorkspace({
          sessions,
          sessionsQueryKey: ['chat', 'sessions'],
          defaultSessionTitle: '新对话',
          historyErrorFallback: '加载历史失败',
          sessionDeletedMessage: '已删除',
          promptSavedMessage: '已保存',
          listMessages,
          createSession: vi.fn(),
          deleteSession: vi.fn(),
          renameSession: vi.fn(),
          updatePreferences: vi.fn(),
          updatePrompt: vi.fn(),
          deleteMessage: vi.fn(),
          streamTurn,
        }),
      { wrapper },
    )

    await act(async () => {
      await result.current.selectSession(sessions[0])
    })
    await act(async () => {
      await result.current.handleRegenerate(1)
    })

    await waitFor(() => expect(listMessages).toHaveBeenCalledTimes(2))
    expect(result.current.messages[1].content).toBe('旧回答')
  })

  it('clears usage when a second usage_round never settles and sums completed rounds', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    )
    const sessions = [
      { id: 100, title: '主会话', modelName: 'gpt-4o', pinned: false, favorite: false },
    ]
    let failSecond = true
    const streamTurn = vi.fn(async ({ callbacks }) => {
      callbacks.onUsageRound({ round: 1, status: 'started' })
      callbacks.onUsage({ promptTokens: 9, completionTokens: 2, totalTokens: 11 }, 1)
      callbacks.onUsageRound({ round: 2, status: 'started' })
      if (failSecond) {
        callbacks.onChunk('partial')
        callbacks.onError('boom')
      } else {
        callbacks.onChunk('complete')
        callbacks.onUsage({ promptTokens: 5, completionTokens: 3, totalTokens: 8 }, 2)
        callbacks.onDone()
      }
    })
    const { result } = renderHook(
      () =>
        useConversationWorkspace({
          sessions,
          sessionsQueryKey: ['chat', 'sessions'],
          defaultSessionTitle: '新对话',
          historyErrorFallback: '加载历史失败',
          sessionDeletedMessage: '已删除',
          promptSavedMessage: '已保存',
          listMessages: vi.fn().mockResolvedValue([]),
          createSession: vi.fn(),
          deleteSession: vi.fn(),
          renameSession: vi.fn(),
          updatePreferences: vi.fn(),
          updatePrompt: vi.fn(),
          deleteMessage: vi.fn(),
          streamTurn,
        }),
      { wrapper },
    )
    await act(async () => {
      await result.current.selectSession(sessions[0])
    })
    act(() => {
      result.current.setInput('q1')
    })
    await act(async () => {
      await result.current.handleSend()
    })
    expect(result.current.messages[1].usage).toBeNull()

    failSecond = false
    act(() => {
      result.current.setInput('q2')
    })
    await act(async () => {
      await result.current.handleSend()
    })
    expect(result.current.messages[3].usage).toEqual({
      promptTokens: 14,
      completionTokens: 5,
      totalTokens: 19,
    })
  })

  it('omits citation offset label when offsets are null', () => {
    render(
      <RagCitationInspector
        sources={[
          {
            document_id: 'd1',
            file_name: 'unknown-offset.txt',
            content: '片段',
            score: 0.8,
            start_offset: null,
            end_offset: null,
          },
        ]}
        highlightedIndex={0}
        desktopOpen
        mobileOpen={false}
        onCloseDesktop={() => {}}
        onMobileOpenChange={() => {}}
      />,
    )
    expect(screen.queryByText(/偏移/)).not.toBeInTheDocument()
  })
})

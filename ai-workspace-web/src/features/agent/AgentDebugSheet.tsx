import { Loader2, Play, Square, Terminal } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { type Agent, type AgentStep, runAgentStream } from '@/api/agent'
import { MarkdownView } from '@/components/MarkdownView'
import {
  Badge,
  Button,
  EmptyState,
  InlineAlert,
  Input,
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  StatusBadge,
  toast,
} from '@/components/ui'
import type { TokenUsage } from '@/types'
import { formatTokenCount, getErrorMessage } from '@/utils/format'
import { type AgentRunStatus, localizeStepType } from './types'

export interface AgentDebugSheetProps {
  agent: Agent | null
  onClose: () => void
}

export function AgentDebugSheet({ agent, onClose }: AgentDebugSheetProps) {
  const [runInput, setRunInput] = useState('')
  const [isStreaming, setIsStreaming] = useState(false)
  const [steps, setSteps] = useState<AgentStep[]>([])
  const [answer, setAnswer] = useState('')
  const [runError, setRunError] = useState<string | null>(null)
  const [runStatus, setRunStatus] = useState<AgentRunStatus>('IDLE')
  const [usage, setUsage] = useState<TokenUsage | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const activeAgentIdRef = useRef<number | undefined>(agent?.id)

  const agentId = agent?.id

  // Reset stream & trajectory whenever target agent changes or closes.
  useEffect(() => {
    if (activeAgentIdRef.current === agentId) return
    activeAgentIdRef.current = agentId
    abortRef.current?.abort()
    abortRef.current = null
    setIsStreaming(false)
    setSteps([])
    setAnswer('')
    setRunError(null)
    setRunStatus('IDLE')
    setUsage(null)
  }, [agentId])

  useEffect(() => () => abortRef.current?.abort(), [])

  function handleClose() {
    abortRef.current?.abort()
    abortRef.current = null
    setIsStreaming(false)
    onClose()
  }

  async function startAgentRun() {
    if (!agent?.id || !runInput.trim() || isStreaming) return
    abortRef.current?.abort()
    const ctrl = new AbortController()
    abortRef.current = ctrl
    setIsStreaming(true)
    setSteps([])
    setAnswer('')
    setRunError(null)
    setRunStatus('RUNNING')
    setUsage(null)

    await runAgentStream(
      agent.id,
      runInput.trim(),
      {
        onStep: (step) => {
          if (abortRef.current !== ctrl) return
          setSteps((prev) => [...prev, step])
        },
        onAnswer: (out) => {
          if (abortRef.current !== ctrl) return
          setAnswer(out)
        },
        onUsage: (nextUsage) => {
          if (abortRef.current !== ctrl) return
          setUsage(nextUsage)
        },
        onDone: () => {
          if (abortRef.current !== ctrl) return
          setIsStreaming(false)
          setRunStatus('SUCCEEDED')
        },
        onCancel: () => {
          if (abortRef.current !== ctrl) return
          setIsStreaming(false)
          setRunStatus('IDLE')
        },
        onError: (err) => {
          if (abortRef.current !== ctrl) return
          const msg = getErrorMessage(err, 'Agent 运行失败')
          setIsStreaming(false)
          setRunStatus('FAILED')
          setRunError(msg)
          toast.error(msg)
        },
      },
      ctrl.signal,
    )
  }

  return (
    <Sheet open={agent !== null} onOpenChange={(open) => !open && handleClose()}>
      <SheetContent side="right" className="w-full max-w-[95vw] sm:w-[560px]">
        <SheetHeader>
          <div className="flex flex-wrap items-center gap-2">
            <SheetTitle className="truncate">流式调试：{agent?.name}</SheetTitle>
            {runStatus !== 'IDLE' ? <StatusBadge status={runStatus} /> : null}
          </div>
          <SheetDescription>
            模型：{agent?.model || '默认模型'} · 实时观察 Think → Act 步骤与最终回答
          </SheetDescription>
        </SheetHeader>

        <SheetBody className="space-y-4">
          <div className="flex items-center gap-2">
            <Input
              value={runInput}
              onChange={(e) => setRunInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  void startAgentRun()
                }
              }}
              placeholder="输入任务指令，按 Enter 执行…"
              aria-label="Agent 任务指令"
              disabled={isStreaming}
            />
            {isStreaming ? (
              <Button variant="destructive" size="sm" onClick={() => abortRef.current?.abort()}>
                <Square className="h-3.5 w-3.5" aria-hidden="true" />
                停止
              </Button>
            ) : (
              <Button size="sm" disabled={!runInput.trim()} onClick={() => void startAgentRun()}>
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
                执行
              </Button>
            )}
          </div>

          {runError ? (
            <InlineAlert variant="danger" title="执行失败">
              {runError}
            </InlineAlert>
          ) : null}

          {isStreaming ? (
            <div className="flex items-center gap-2 rounded-[var(--radius-control)] border border-line bg-surface-subtle/60 px-3 py-2 text-xs text-ink-secondary">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-primary-text" aria-hidden="true" />
              <span>Agent 正在执行推理与工具调用…</span>
            </div>
          ) : null}

          {steps.length > 0 ? (
            <div className="overflow-hidden rounded-[var(--radius-panel)] border border-line bg-surface">
              <div className="flex items-center justify-between border-b border-line bg-surface-subtle/60 px-3 py-2 text-xs font-semibold text-ink">
                <span>执行轨迹</span>
                <span className="font-mono text-[11px] text-ink-muted tabular-nums">
                  {steps.length} 步
                </span>
              </div>
              <div className="divide-y divide-line">
                {steps.map((st, idx) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: execution trace steps are append-only without stable server IDs
                  <div key={`${st.type}-${st.tool ?? 'step'}-${idx}`} className="p-3 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-[11px] text-ink-muted tabular-nums">
                        #{idx + 1}
                      </span>
                      <Badge variant="outline">{localizeStepType(st.type)}</Badge>
                      {st.tool ? (
                        <span className="font-mono font-medium text-ink">{st.tool}</span>
                      ) : null}
                    </div>
                    {st.content ? (
                      <div className="mt-1.5 whitespace-pre-wrap leading-5 text-ink-secondary">
                        {st.content}
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {answer ? (
            <div className="space-y-2 border-t border-line pt-4">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-ink">最终回答</span>
                {usage ? (
                  <span className="font-mono text-[11px] text-ink-muted tabular-nums">
                    Tokens：{formatTokenCount(usage.totalTokens)}
                  </span>
                ) : null}
              </div>
              <MarkdownView content={answer} />
            </div>
          ) : !isStreaming && steps.length === 0 && !runError ? (
            <EmptyState
              compact
              icon={<Terminal className="h-4 w-4" aria-hidden="true" />}
              title="准备就绪"
              description="在上方输入任务指令并按 Enter，即可实时查看工具调用步骤与最终回答"
            />
          ) : null}
        </SheetBody>
      </SheetContent>
    </Sheet>
  )
}

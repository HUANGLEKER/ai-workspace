import { useMutation } from '@tanstack/react-query'
import { Loader2, Play, Users } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { type AgentTeam, type AgentTeamRunResult, runAgentTeam } from '@/api/agent'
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
import { getErrorMessage } from '@/utils/format'
import {
  hasVisibleStepOutput,
  isTeamRunSucceeded,
  localizeRoutingMode,
  localizeStepType,
} from './types'

export interface TeamDebugSheetProps {
  team: AgentTeam | null
  agentNameMap: Map<number, string>
  onClose: () => void
}

export function TeamDebugSheet({ team, agentNameMap, onClose }: TeamDebugSheetProps) {
  const [teamInput, setTeamInput] = useState('')
  const [runningTeamId, setRunningTeamId] = useState<number | null>(null)
  const [teamResult, setTeamResult] = useState<AgentTeamRunResult | null>(null)
  const [teamRunRequestError, setTeamRunRequestError] = useState<string | null>(null)

  const activeTeamRunRef = useRef<{ teamId: number; seq: number } | null>(null)
  const openTeamIdRef = useRef<number | null>(null)
  const teamRunSeqRef = useRef(0)

  const teamId = team?.id ?? null

  useEffect(() => {
    openTeamIdRef.current = teamId
    setTeamResult(null)
    setTeamRunRequestError(null)
  }, [teamId])

  const teamRunMutation = useMutation({
    mutationFn: ({ id, input }: { id: number; input: string; seq: number }) =>
      runAgentTeam(id, input),
    onMutate: ({ id, seq }) => {
      activeTeamRunRef.current = { teamId: id, seq }
      setRunningTeamId(id)
      setTeamRunRequestError(null)
    },
    onSuccess: (res, variables) => {
      if (
        activeTeamRunRef.current?.seq !== variables.seq ||
        openTeamIdRef.current !== variables.id
      ) {
        return
      }
      setTeamResult(res)
      // Agent Team 的 data.status / errorMsg 决定执行结果，禁止将 HTTP 200 一律视为成功
      if (isTeamRunSucceeded(res)) {
        toast.success('协作团队执行完成')
      } else {
        toast.error(res.errorMsg || '协作团队执行未成功，请查看下方步骤详情。')
      }
    },
    onError: (err, variables) => {
      if (
        activeTeamRunRef.current?.seq !== variables.seq ||
        openTeamIdRef.current !== variables.id
      ) {
        return
      }
      // Axios interceptor already triggers a single error toast; only update inline alert here.
      setTeamRunRequestError(getErrorMessage(err, '协作团队运行请求失败'))
    },
    onSettled: (_, __, variables) => {
      if (activeTeamRunRef.current?.seq === variables.seq) {
        activeTeamRunRef.current = null
        setRunningTeamId(null)
      }
    },
  })

  const isCurrentTeamRunning =
    teamRunMutation.isPending && team?.id != null && runningTeamId === team.id

  function handleStartTeamRun() {
    if (!team?.id || !teamInput.trim() || isCurrentTeamRunning) return
    const seq = ++teamRunSeqRef.current
    teamRunMutation.mutate({ id: team.id, input: teamInput.trim(), seq })
  }

  function handleClose() {
    openTeamIdRef.current = null
    onClose()
  }

  const teamResultSucceeded = teamResult ? isTeamRunSucceeded(teamResult) : false

  return (
    <Sheet open={team !== null} onOpenChange={(open) => !open && handleClose()}>
      <SheetContent side="right" className="w-full max-w-[95vw] sm:w-[600px]">
        <SheetHeader>
          <div className="flex flex-wrap items-center gap-2">
            <SheetTitle className="truncate">协作团队运行：{team?.name}</SheetTitle>
            {isCurrentTeamRunning ? (
              <StatusBadge status="RUNNING" />
            ) : teamResult ? (
              <StatusBadge status={teamResult.status || 'UNKNOWN'} />
            ) : null}
          </div>
          <SheetDescription>
            路由模式：{localizeRoutingMode(team?.routingMode)} ·
            终态由服务端返回的实际状态与错误信息决定
          </SheetDescription>
        </SheetHeader>

        <SheetBody className="space-y-4">
          <div className="flex items-center gap-2">
            <Input
              value={teamInput}
              onChange={(e) => setTeamInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  handleStartTeamRun()
                }
              }}
              placeholder="输入交由协作团队处理的任务指令，按 Enter 执行…"
              aria-label="协作团队任务指令"
              disabled={isCurrentTeamRunning}
            />
            <Button
              size="sm"
              loading={isCurrentTeamRunning}
              disabled={!teamInput.trim()}
              onClick={handleStartTeamRun}
            >
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
              执行
            </Button>
          </div>

          {teamRunRequestError ? (
            <InlineAlert variant="danger" title="运行请求失败">
              {teamRunRequestError}
            </InlineAlert>
          ) : null}

          {isCurrentTeamRunning ? (
            <div className="flex items-center gap-2 rounded-[var(--radius-control)] border border-line bg-surface-subtle/60 px-3 py-2 text-xs text-ink-secondary">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-primary-text" aria-hidden="true" />
              <span>协作团队正在按路由策略执行成员任务…</span>
            </div>
          ) : null}

          {teamResult ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-control)] border border-line bg-surface-subtle/50 px-3 py-2 text-xs">
                <span className="font-mono font-medium text-ink tabular-nums">
                  Run #{teamResult.runId}
                </span>
                <StatusBadge status={teamResult.status || 'UNKNOWN'} />
              </div>

              {!teamResultSucceeded ? (
                <InlineAlert variant="danger" title="团队执行失败">
                  {teamResult.errorMsg || '协作团队执行未成功，请查看下方步骤详情。'}
                </InlineAlert>
              ) : null}

              {teamResult.steps && teamResult.steps.length > 0 ? (
                <div className="overflow-hidden rounded-[var(--radius-panel)] border border-line bg-surface">
                  <div className="flex items-center justify-between border-b border-line bg-surface-subtle/60 px-3 py-2 text-xs font-semibold text-ink">
                    <span>协作步骤</span>
                    <span className="font-mono text-[11px] text-ink-muted tabular-nums">
                      {teamResult.steps.length} 步
                    </span>
                  </div>
                  <div className="divide-y divide-line">
                    {teamResult.steps.map((step) => (
                      <div key={step.id ?? step.stepNo} className="space-y-1.5 p-3 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-[11px] text-ink-muted tabular-nums">
                              #{step.stepNo}
                            </span>
                            <span className="font-medium text-ink">
                              {step.agentId != null
                                ? (agentNameMap.get(step.agentId) ?? `Agent #${step.agentId}`)
                                : '协调节点'}
                            </span>
                            {step.stepType ? (
                              <Badge variant="outline">{localizeStepType(step.stepType)}</Badge>
                            ) : null}
                          </div>
                          <div className="flex items-center gap-1.5">
                            {step.latencyMs != null ? (
                              <span className="font-mono text-[11px] text-ink-muted tabular-nums">
                                {step.latencyMs} ms
                              </span>
                            ) : null}
                            {step.status ? <StatusBadge status={step.status} /> : null}
                          </div>
                        </div>
                        {hasVisibleStepOutput(step.output) ? (
                          <pre className="max-h-28 overflow-auto rounded-[var(--radius-sm)] border border-line bg-surface-subtle/60 p-2 font-mono text-[11px] text-ink-secondary">
                            {step.output}
                          </pre>
                        ) : null}
                        {step.errorMsg ? (
                          <p className="text-xs text-danger">{step.errorMsg}</p>
                        ) : null}
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}

              {teamResult.output ? (
                <div className="space-y-2 border-t border-line pt-4">
                  <div className="text-xs font-semibold text-ink">最终输出</div>
                  <MarkdownView content={teamResult.output} />
                </div>
              ) : null}
            </div>
          ) : !isCurrentTeamRunning && !teamRunRequestError ? (
            <EmptyState
              compact
              icon={<Users className="h-4 w-4" aria-hidden="true" />}
              title="等待任务输入"
              description="输入任务指令后点击执行，将展示团队运行终态、各成员步骤耗时与最终输出"
            />
          ) : null}
        </SheetBody>
      </SheetContent>
    </Sheet>
  )
}

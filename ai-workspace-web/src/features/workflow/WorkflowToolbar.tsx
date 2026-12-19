import { PanelLeft, Play, Save, SlidersHorizontal } from 'lucide-react'
import { Button, Input, Tooltip } from '@/components/ui'
import { WORKFLOW_PALETTE, type WorkflowNodeKind } from './workflowDefinition'

export interface WorkflowToolbarProps {
  wfName: string
  wfDesc: string
  onWfNameChange: (value: string) => void
  onWfDescChange: (value: string) => void
  sidebarOpen: boolean
  onToggleSidebar: () => void
  onOpenMobileSidebar: () => void
  hasSelectedNode: boolean
  onOpenMobileInspector: () => void
  onSave: () => void
  isSaving: boolean
  canRun: boolean
  onOpenRunDialog: () => void
  onAddNode: (type: WorkflowNodeKind, defaultLabel: string) => void
  nodeCount: number
  edgeCount: number
}

export function WorkflowToolbar({
  wfName,
  wfDesc,
  onWfNameChange,
  onWfDescChange,
  sidebarOpen,
  onToggleSidebar,
  onOpenMobileSidebar,
  hasSelectedNode,
  onOpenMobileInspector,
  onSave,
  isSaving,
  canRun,
  onOpenRunDialog,
  onAddNode,
  nodeCount,
  edgeCount,
}: WorkflowToolbarProps) {
  return (
    <div className="shrink-0 border-b border-line bg-surface">
      {/* Top row: metadata & primary actions */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-3 py-2">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <Tooltip content={sidebarOpen ? '收起工作流列表' : '展开工作流列表'} side="bottom">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={sidebarOpen ? '收起工作流列表' : '展开工作流列表'}
              aria-pressed={sidebarOpen}
              onClick={onToggleSidebar}
              className="hidden shrink-0 lg:inline-flex"
            >
              <PanelLeft className="h-4 w-4" aria-hidden="true" />
            </Button>
          </Tooltip>

          <Tooltip content="打开工作流列表" side="bottom">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="打开工作流列表"
              onClick={onOpenMobileSidebar}
              className="shrink-0 lg:hidden"
            >
              <PanelLeft className="h-4 w-4" aria-hidden="true" />
            </Button>
          </Tooltip>

          <Input
            size="sm"
            value={wfName}
            onChange={(e) => onWfNameChange(e.target.value)}
            placeholder="工作流名称"
            aria-label="工作流名称"
            className="w-36 shrink-0 font-medium sm:w-44 lg:w-48"
          />
          <Input
            size="sm"
            value={wfDesc}
            onChange={(e) => onWfDescChange(e.target.value)}
            placeholder="工作流描述（可选）"
            aria-label="工作流描述"
            className="min-w-[120px] flex-1"
          />
        </div>

        <div className="flex shrink-0 items-center gap-1.5 whitespace-nowrap">
          <span className="hidden shrink-0 whitespace-nowrap text-[11px] text-ink-muted tabular-nums xl:inline">
            {nodeCount} 节点 · {edgeCount} 连线
          </span>
          {hasSelectedNode ? (
            <Tooltip content="编辑选中节点属性" side="bottom">
              <Button
                variant="outline"
                size="sm"
                className="shrink-0 whitespace-nowrap lg:hidden"
                onClick={onOpenMobileInspector}
              >
                <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                节点属性
              </Button>
            </Tooltip>
          ) : null}
          <Button
            variant="outline"
            size="sm"
            loading={isSaving}
            className="shrink-0 whitespace-nowrap"
            onClick={onSave}
          >
            <Save className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            保存
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={!canRun}
            className="shrink-0 whitespace-nowrap"
            onClick={onOpenRunDialog}
          >
            <Play className="h-3.5 w-3.5 shrink-0 text-primary-text" aria-hidden="true" />
            异步运行
          </Button>
        </div>
      </div>

      {/* Bottom row: non-wrapping horizontal node palette */}
      <div className="flex items-center gap-1.5 overflow-x-auto bg-surface-subtle/40 px-3 py-1.5">
        <span className="mr-0.5 shrink-0 whitespace-nowrap text-[11px] font-medium text-ink-muted">
          添加节点：
        </span>
        {WORKFLOW_PALETTE.map((item) => (
          <Button
            key={item.type}
            variant="secondary"
            size="xs"
            className="shrink-0 whitespace-nowrap"
            onClick={() => onAddNode(item.type, `${item.label} 节点`)}
          >
            + {item.label}
          </Button>
        ))}
      </div>
    </div>
  )
}

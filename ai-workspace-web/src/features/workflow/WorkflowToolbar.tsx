import { Button, Input, Tooltip } from '@/components/ui'
import { PanelLeft, Play, Save } from 'lucide-react'
import { WORKFLOW_PALETTE, type WorkflowNodeKind } from './workflowDefinition'

export interface WorkflowToolbarProps {
  wfName: string
  wfDesc: string
  onWfNameChange: (value: string) => void
  onWfDescChange: (value: string) => void
  sidebarOpen: boolean
  onToggleSidebar: () => void
  onOpenMobileSidebar: () => void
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
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2">
        <Tooltip content={sidebarOpen ? '收起工作流列表' : '展开工作流列表'} side="bottom">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={sidebarOpen ? '收起工作流列表' : '展开工作流列表'}
            aria-pressed={sidebarOpen}
            onClick={onToggleSidebar}
            className="hidden lg:inline-flex"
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
            className="lg:hidden"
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
          className="w-44 sm:w-52 font-medium"
        />
        <Input
          size="sm"
          value={wfDesc}
          onChange={(e) => onWfDescChange(e.target.value)}
          placeholder="工作流描述（可选）"
          aria-label="工作流描述"
          className="min-w-[140px] flex-1"
        />

        <div className="ml-auto flex items-center gap-1.5">
          <span className="hidden text-[11px] text-ink-muted tabular-nums xl:inline">
            {nodeCount} 节点 · {edgeCount} 连线
          </span>
          <Button variant="outline" size="sm" loading={isSaving} onClick={onSave}>
            <Save className="h-3.5 w-3.5" aria-hidden="true" />
            保存
          </Button>
          <Button size="sm" disabled={!canRun} onClick={onOpenRunDialog}>
            <Play className="h-3.5 w-3.5" aria-hidden="true" />
            异步运行
          </Button>
        </div>
      </div>

      {/* Bottom row: node palette */}
      <div className="flex flex-wrap items-center gap-1.5 bg-surface-subtle/40 px-3 py-1.5">
        <span className="mr-0.5 text-[11px] font-medium text-ink-muted">添加节点：</span>
        {WORKFLOW_PALETTE.map((item) => (
          <Button
            key={item.type}
            variant="secondary"
            size="xs"
            onClick={() => onAddNode(item.type, `${item.label} 节点`)}
          >
            + {item.label}
          </Button>
        ))}
      </div>
    </div>
  )
}

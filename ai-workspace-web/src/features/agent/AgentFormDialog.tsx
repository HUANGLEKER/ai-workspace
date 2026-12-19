import { RefreshCw } from 'lucide-react'
import type { Agent } from '@/api/agent'
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FormField,
  InlineAlert,
  Input,
  Select,
  Textarea,
} from '@/components/ui'
import type { ChatModel } from '@/types'
import type { AgentFormState } from './types'

export interface AgentFormDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  editingAgent: Agent | null
  form: AgentFormState
  onChange: (updater: (prev: AgentFormState) => AgentFormState) => void
  error: string | null
  onClearError: () => void
  enabledModels: ChatModel[]
  modelsError?: string | null
  onRetryModels?: () => void
  isSubmitting: boolean
  onSubmit: () => void
}

export function AgentFormDialog({
  open,
  onOpenChange,
  editingAgent,
  form,
  onChange,
  error,
  onClearError,
  enabledModels,
  modelsError,
  onRetryModels,
  isSubmitting,
  onSubmit,
}: AgentFormDialogProps) {
  const hasCustomModel =
    Boolean(form.model) && !enabledModels.some((m) => m.modelName === form.model)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>{editingAgent ? '编辑 Agent' : '新建 Agent'}</DialogTitle>
          <DialogDescription>
            配置智能体名称、推理模型与系统提示词，按当前用户私有归属隔离
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <FormField label="名称" htmlFor="ag-name" required error={error}>
            <Input
              id="ag-name"
              value={form.name}
              invalid={Boolean(error)}
              placeholder="例如：代码评审助手"
              onChange={(e) => {
                onChange((f) => ({ ...f, name: e.target.value }))
                if (error) onClearError()
              }}
            />
          </FormField>

          {modelsError ? (
            <InlineAlert variant="warning" title="模型列表加载失败">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>{modelsError}</span>
                {onRetryModels ? (
                  <Button variant="outline" size="xs" onClick={onRetryModels}>
                    <RefreshCw className="h-3 w-3" aria-hidden="true" />
                    重试
                  </Button>
                ) : null}
              </div>
            </InlineAlert>
          ) : null}

          <FormField
            label="模型（可选）"
            htmlFor="ag-model"
            hint={
              enabledModels.length > 0
                ? '留空将使用系统默认模型'
                : '未获取到模型列表，可留空或手动输入模型标识'
            }
          >
            {enabledModels.length > 0 ? (
              <Select
                id="ag-model"
                value={form.model}
                onChange={(e) => onChange((f) => ({ ...f, model: e.target.value }))}
              >
                <option value="">使用系统默认模型</option>
                {enabledModels.map((m) => (
                  <option key={m.id ?? m.modelName} value={m.modelName}>
                    {m.modelName}
                    {m.provider ? ` (${m.provider})` : ''}
                  </option>
                ))}
                {hasCustomModel ? (
                  <option value={form.model}>{form.model}（当前配置）</option>
                ) : null}
              </Select>
            ) : (
              <Input
                id="ag-model"
                value={form.model}
                placeholder="留空使用默认模型"
                onChange={(e) => onChange((f) => ({ ...f, model: e.target.value }))}
              />
            )}
          </FormField>

          <FormField label="描述" htmlFor="ag-desc">
            <Input
              id="ag-desc"
              value={form.description}
              placeholder="简述该 Agent 的职责与适用场景"
              onChange={(e) => onChange((f) => ({ ...f, description: e.target.value }))}
            />
          </FormField>

          <FormField label="系统提示词" htmlFor="ag-prompt">
            <Textarea
              id="ag-prompt"
              rows={4}
              value={form.systemPrompt}
              placeholder="定义 Agent 的角色、推理原则与输出规范…"
              onChange={(e) => onChange((f) => ({ ...f, systemPrompt: e.target.value }))}
            />
          </FormField>
        </div>

        <DialogFooter>
          <Button
            variant="outline"
            size="sm"
            disabled={isSubmitting}
            onClick={() => onOpenChange(false)}
          >
            取消
          </Button>
          <Button size="sm" loading={isSubmitting} onClick={onSubmit}>
            保存
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

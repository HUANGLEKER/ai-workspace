import { useId } from 'react'
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FormField,
  Textarea,
} from '@/components/ui'

export interface SystemPromptDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description: string
  placeholder: string
  value: string
  onChange: (value: string) => void
  saving: boolean
  onSave: () => void
}

export function SystemPromptDialog({
  open,
  onOpenChange,
  title,
  description,
  placeholder,
  value,
  onChange,
  saving,
  onSave,
}: SystemPromptDialogProps) {
  const textareaId = useId()

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (saving) return
        onOpenChange(next)
      }}
    >
      <DialogContent size="md" showClose={!saving}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>

        <FormField
          label="系统提示词"
          htmlFor={textareaId}
          hint="留空则恢复默认系统行为，修改仅作用于当前会话"
        >
          <Textarea
            id={textareaId}
            rows={6}
            value={value}
            disabled={saving}
            onChange={(e) => onChange(e.target.value)}
            placeholder={placeholder}
          />
        </FormField>

        <DialogFooter>
          <Button variant="outline" size="sm" disabled={saving} onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button size="sm" loading={saving} onClick={onSave}>
            保存
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

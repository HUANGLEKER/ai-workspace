import { type FormEvent, useEffect, useId, useRef, useState } from 'react'
import { Button } from './button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from './dialog'
import { FormField } from './form-field'
import { Input } from './input'

export interface PromptDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description?: string
  label: string
  placeholder?: string
  defaultValue?: string
  confirmText?: string
  cancelText?: string
  loading?: boolean
  required?: boolean
  maxLength?: number
  validate?: (value: string) => string | null
  onConfirm: (value: string) => void | Promise<void>
}

export function PromptDialog({
  open,
  onOpenChange,
  title,
  description,
  label,
  placeholder,
  defaultValue = '',
  confirmText = '确认',
  cancelText = '取消',
  loading = false,
  required = true,
  maxLength,
  validate,
  onConfirm,
}: PromptDialogProps) {
  const inputId = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const [value, setValue] = useState(defaultValue)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (open) {
      setValue(defaultValue)
      setError(null)
    }
  }, [open, defaultValue])

  function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (loading) return
    const trimmed = value.trim()
    if (required && !trimmed) {
      setError(`请输入${label}`)
      return
    }
    if (validate) {
      const validationError = validate(trimmed)
      if (validationError) {
        setError(validationError)
        return
      }
    }
    setError(null)
    void onConfirm(trimmed)
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (loading) return
        onOpenChange(next)
      }}
    >
      <DialogContent
        size="sm"
        showClose={!loading}
        {...(!description ? { 'aria-describedby': undefined } : {})}
        onOpenAutoFocus={(e) => {
          e.preventDefault()
          inputRef.current?.focus()
        }}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description ? <DialogDescription>{description}</DialogDescription> : null}
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <FormField label={label} htmlFor={inputId} required={required} error={error}>
            <Input
              ref={inputRef}
              id={inputId}
              value={value}
              maxLength={maxLength}
              placeholder={placeholder}
              invalid={Boolean(error)}
              disabled={loading}
              onChange={(e) => {
                setValue(e.target.value)
                if (error) setError(null)
              }}
            />
          </FormField>
          <DialogFooter className="mt-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={loading}
              onClick={() => onOpenChange(false)}
            >
              {cancelText}
            </Button>
            <Button type="submit" size="sm" loading={loading}>
              {confirmText}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

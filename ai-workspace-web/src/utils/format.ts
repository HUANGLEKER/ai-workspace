import { localizeRequestError } from '@/locales/zh-CN'

/**
 * 格式化字节大小为可读单位（B / KB / MB / GB）。
 * 缺失、非有限数或负数返回 '—'，0 字节返回 '0 B'。
 */
export function formatFileSize(bytes?: number | null): string {
  if (bytes == null || !Number.isFinite(bytes) || bytes < 0) return '—'
  if (bytes === 0) return '0 B'
  if (bytes < 1024) return `${Math.round(bytes)} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

function formatDateParts(date: Date, includeSeconds: boolean): string {
  const base = `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`
  return includeSeconds ? `${base}:${pad2(date.getSeconds())}` : base
}

/**
 * 格式化时间戳（秒/毫秒）、Date 或时间字符串。
 * 非 ISO 格式字符串原样保留；无效或缺失值返回 '—'。
 */
export function formatTime(
  value?: number | string | Date | null,
  options?: { includeSeconds?: boolean },
): string {
  if (value == null || value === '') return '—'
  const includeSeconds = options?.includeSeconds ?? false

  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? '—' : formatDateParts(value, includeSeconds)
  }

  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return '—'
    if (/^\d{4}-\d{2}-\d{2}T/.test(trimmed)) {
      const parsed = new Date(trimmed)
      if (!Number.isNaN(parsed.getTime())) {
        return formatDateParts(parsed, includeSeconds)
      }
    }
    return trimmed
  }

  if (!Number.isFinite(value) || value <= 0) return '—'
  const ms = value < 1e12 ? value * 1000 : value
  const parsed = new Date(ms)
  if (Number.isNaN(parsed.getTime())) return '—'
  return formatDateParts(parsed, includeSeconds)
}

/**
 * 格式化 Token 用量：缺失（null/undefined/NaN）严格显示 '未采集'，不得伪造为 0。
 */
export function formatTokenCount(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return '未采集'
  return Math.round(value).toLocaleString()
}

/**
 * 统一提取并中文化错误消息。
 */
export function getErrorMessage(err: unknown, fallback = '操作失败'): string {
  if (err instanceof Error && err.message.trim()) {
    return localizeRequestError(err.message)
  }
  if (typeof err === 'string' && err.trim()) {
    return localizeRequestError(err)
  }
  return fallback
}

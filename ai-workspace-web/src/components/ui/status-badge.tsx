import { cn } from '@/lib/cn'
import { localizeStatus } from '@/locales/zh-CN'
import { Badge, type BadgeProps } from './badge'

type SemanticVariant = NonNullable<BadgeProps['variant']>

const SUCCESS_STATES = new Set([
  'UP',
  'DONE',
  'SUCCEEDED',
  'SUCCESS',
  'COMPLETED',
  'APPROVED',
  'ENABLED',
  'ACTIVE',
  'ONLINE',
  'OK',
  'HEALTHY',
])

const INFO_STATES = new Set([
  'RUNNING',
  'PROCESSING',
  'DISPATCHING',
  'IN_PROGRESS',
  'QUEUED',
  'STARTING',
])

const WARNING_STATES = new Set([
  'PENDING',
  'WAITING',
  'APPROVAL_REQUIRED',
  'UNKNOWN',
  'PAUSED',
  'DEGRADED',
  'TIMEOUT',
])

const DANGER_STATES = new Set([
  'FAILED',
  'ERROR',
  'DOWN',
  'REJECTED',
  'INVALIDATED',
  'EXPIRED',
  'UNHEALTHY',
])

const SECONDARY_STATES = new Set([
  'CANCELED',
  'CANCELLED',
  'SKIPPED',
  'DISABLED',
  'INACTIVE',
  'OFFLINE',
  'ARCHIVED',
])

export function getStatusVariant(
  status: string | number | boolean | null | undefined,
): SemanticVariant {
  if (typeof status === 'boolean') return status ? 'success' : 'secondary'
  if (typeof status === 'number') return status === 1 ? 'success' : 'secondary'
  const normalized = (status ?? '').trim().toUpperCase()
  if (!normalized) return 'secondary'
  if (SUCCESS_STATES.has(normalized)) return 'success'
  if (INFO_STATES.has(normalized)) return 'info'
  if (WARNING_STATES.has(normalized)) return 'warning'
  if (DANGER_STATES.has(normalized)) return 'danger'
  if (SECONDARY_STATES.has(normalized)) return 'secondary'
  return 'secondary'
}

export interface StatusBadgeProps extends Omit<BadgeProps, 'variant' | 'children'> {
  status: string | number | boolean | null | undefined
  label?: string
  variant?: SemanticVariant
  dot?: boolean
}

export function StatusBadge({
  status,
  label,
  variant,
  dot = true,
  className,
  ...props
}: StatusBadgeProps) {
  const normalizedKey =
    typeof status === 'boolean'
      ? status
        ? 'ENABLED'
        : 'DISABLED'
      : typeof status === 'number'
        ? status === 1
          ? 'ENABLED'
          : 'DISABLED'
        : (status ?? '').trim()

  const resolvedVariant = variant ?? getStatusVariant(status)
  const displayLabel = label ?? localizeStatus(normalizedKey)

  return (
    <Badge
      variant={resolvedVariant}
      dot={dot}
      className={cn('whitespace-nowrap shrink-0', className)}
      {...props}
    >
      {displayLabel}
    </Badge>
  )
}

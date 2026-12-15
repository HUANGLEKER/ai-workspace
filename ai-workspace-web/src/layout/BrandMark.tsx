import { cn } from '@/lib/cn'

export interface BrandMarkProps {
  size?: 'sm' | 'md' | 'lg'
  className?: string
}

const sizeClasses: Record<NonNullable<BrandMarkProps['size']>, string> = {
  sm: 'h-7 w-7 rounded-[var(--radius-control)]',
  md: 'h-8 w-8 rounded-[var(--radius-control)]',
  lg: 'h-9 w-9 rounded-[var(--radius-panel)]',
}

const svgSizes: Record<NonNullable<BrandMarkProps['size']>, string> = {
  sm: 'h-4 w-4',
  md: 'h-[18px] w-[18px]',
  lg: 'h-5 w-5',
}

export function BrandMark({ size = 'sm', className }: BrandMarkProps) {
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center justify-center bg-primary text-primary-fg',
        sizeClasses[size],
        className,
      )}
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={svgSizes[size]}
        aria-hidden="true"
      >
        <rect
          x="3.5"
          y="3.5"
          width="7"
          height="7"
          rx="1.75"
          stroke="currentColor"
          strokeWidth="2"
        />
        <rect
          x="13.5"
          y="3.5"
          width="7"
          height="7"
          rx="1.75"
          fill="currentColor"
          fillOpacity="0.28"
          stroke="currentColor"
          strokeWidth="2"
        />
        <rect
          x="3.5"
          y="13.5"
          width="7"
          height="7"
          rx="1.75"
          fill="currentColor"
          fillOpacity="0.28"
          stroke="currentColor"
          strokeWidth="2"
        />
        <path
          d="M14 17H20.5M17.25 13.75V20.25"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
        />
      </svg>
    </span>
  )
}

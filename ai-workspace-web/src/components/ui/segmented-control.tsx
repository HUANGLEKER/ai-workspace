import { type KeyboardEvent, useId, useRef } from 'react'
import { cn } from '@/lib/cn'
import { SelectionIndicator } from './selection-indicator'

export interface SegmentedControlOption<T extends string = string> {
  value: T
  label: string
  count?: number
}

export interface SegmentedControlProps<T extends string = string> {
  options: ReadonlyArray<SegmentedControlOption<T>>
  value: T
  onValueChange: (value: T) => void
  size?: 'sm' | 'md'
  ariaLabel?: string
  className?: string
}

const itemSizeClasses: Record<NonNullable<SegmentedControlProps['size']>, string> = {
  sm: 'h-7 px-2.5 text-xs',
  md: 'h-8 px-3 text-[13px]',
}

export function SegmentedControl<T extends string = string>({
  options,
  value,
  onValueChange,
  size = 'sm',
  ariaLabel,
  className,
}: SegmentedControlProps<T>) {
  const buttonRefs = useRef<Array<HTMLButtonElement | null>>([])
  const indicatorId = useId()
  const activeIndex = options.findIndex((opt) => opt.value === value)

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (options.length === 0) return
    let nextIndex: number | null = null
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      nextIndex = (index + 1) % options.length
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      nextIndex = (index - 1 + options.length) % options.length
    } else if (event.key === 'Home') {
      nextIndex = 0
    } else if (event.key === 'End') {
      nextIndex = options.length - 1
    }
    if (nextIndex === null) return
    event.preventDefault()
    const nextOption = options[nextIndex]
    if (nextOption) {
      onValueChange(nextOption.value)
      buttonRefs.current[nextIndex]?.focus()
    }
  }

  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className={cn(
        'inline-flex items-center gap-0.5 rounded-[var(--radius-control)] border border-line bg-surface-subtle p-0.5',
        className,
      )}
    >
      {options.map((option, index) => {
        const selected = option.value === value
        const isTabbable = activeIndex === -1 ? index === 0 : selected
        return (
          // biome-ignore lint/a11y/useSemanticElements: WAI-ARIA radiogroup pattern for custom segmented toggle buttons
          <button
            key={option.value}
            ref={(el) => {
              buttonRefs.current[index] = el
            }}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={isTabbable ? 0 : -1}
            onClick={() => {
              if (!selected) onValueChange(option.value)
            }}
            onKeyDown={(e) => handleKeyDown(e, index)}
            className={cn(
              'relative isolate inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-[var(--radius-sm)] border border-transparent font-medium transition-colors duration-[var(--duration-fast)] cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--c-focus-ring)]',
              itemSizeClasses[size],
              selected ? 'text-ink' : 'text-ink-muted hover:text-ink',
            )}
          >
            {selected && (
              <SelectionIndicator
                id={indicatorId}
                className="-inset-px -z-10 rounded-[inherit] border border-line bg-surface-raised"
              />
            )}
            <span>{option.label}</span>
            {option.count !== undefined ? (
              <span
                className={cn(
                  'text-[11px] leading-none tabular-nums',
                  selected ? 'text-ink-secondary' : 'text-ink-muted',
                )}
              >
                {option.count}
              </span>
            ) : null}
          </button>
        )
      })}
    </div>
  )
}

import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useDebouncedValue } from '../useDebouncedValue'

describe('useDebouncedValue', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('debounces rapid updates and only emits latest value after delay', () => {
    const { result, rerender } = renderHook(({ value, delay }) => useDebouncedValue(value, delay), {
      initialProps: { value: 'a', delay: 250 },
    })

    expect(result.current).toBe('a')

    rerender({ value: 'ab', delay: 250 })
    act(() => {
      vi.advanceTimersByTime(150)
    })
    expect(result.current).toBe('a')

    rerender({ value: 'abc', delay: 250 })
    act(() => {
      vi.advanceTimersByTime(150)
    })
    expect(result.current).toBe('a')

    act(() => {
      vi.advanceTimersByTime(100)
    })
    expect(result.current).toBe('abc')
  })
})

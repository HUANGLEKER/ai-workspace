import { describe, expect, it } from 'vitest'
import { formatFileSize, formatTime, formatTokenCount, getErrorMessage } from '../format'

describe('format utilities', () => {
  it('formats file sizes cleanly across B, KB, MB, GB and missing values', () => {
    expect(formatFileSize(undefined)).toBe('—')
    expect(formatFileSize(null)).toBe('—')
    expect(formatFileSize(-1)).toBe('—')
    expect(formatFileSize(0)).toBe('0 B')
    expect(formatFileSize(512)).toBe('512 B')
    expect(formatFileSize(1536)).toBe('1.5 KB')
    expect(formatFileSize(2.5 * 1024 * 1024)).toBe('2.50 MB')
    expect(formatFileSize(1.5 * 1024 * 1024 * 1024)).toBe('1.50 GB')
  })

  it('formats timestamps, dates, and strings while preserving already-formatted strings', () => {
    expect(formatTime(undefined)).toBe('—')
    expect(formatTime(null)).toBe('—')
    expect(formatTime('')).toBe('—')
    expect(formatTime(0)).toBe('—')
    expect(formatTime('2026-09-19 14:30')).toBe('2026-09-19 14:30')

    const localDate = new Date(2026, 8, 19, 9, 5, 7)
    expect(formatTime(localDate)).toBe('2026-09-19 09:05')
    expect(formatTime(localDate, { includeSeconds: true })).toBe('2026-09-19 09:05:07')
    expect(formatTime(Math.floor(localDate.getTime() / 1000))).toBe('2026-09-19 09:05')
    expect(formatTime(localDate.getTime())).toBe('2026-09-19 09:05')
  })

  it('formats token counts without fabricating zero for missing values', () => {
    expect(formatTokenCount(null)).toBe('未采集')
    expect(formatTokenCount(undefined)).toBe('未采集')
    expect(formatTokenCount(Number.NaN)).toBe('未采集')
    expect(formatTokenCount(0)).toBe('0')
    expect(formatTokenCount(12480)).toBe('12,480')
  })

  it('extracts and localizes error messages with fallback', () => {
    expect(getErrorMessage(new Error('Network Error'))).toBe('网络连接失败，请检查网络后重试')
    expect(getErrorMessage(new Error('timeout of 30000ms exceeded'))).toBe('请求超时，请稍后重试')
    expect(getErrorMessage(new Error('模型已停用'))).toBe('模型已停用')
    expect(getErrorMessage('Failed to fetch')).toBe('网络连接失败，请检查网络后重试')
    expect(getErrorMessage(null, '保存失败')).toBe('保存失败')
  })
})

import { readFileSync, readdirSync } from 'node:fs'
import { extname, join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import { localizeRequestError, localizeStatus } from '../zh-CN'

const sourceRoot = join(process.cwd(), 'src')
const allowedTokens = new Set([
  'AI',
  'API',
  'RAG',
  'Agent',
  'Team',
  'Workflow',
  'Webhook',
  'MCP',
  'Token',
  'Trace',
  'Request',
  'ID',
  'JSON',
  'URL',
  'HTTP',
  'SSE',
  'OAuth',
  'USD',
  'PDF',
  'Markdown',
  'Mermaid',
  'MinIO',
  'MySQL',
  'Redis',
  'ChromaDB',
  'MeiliSearch',
  'OCR',
  'LLM',
  'Ctrl',
  'Enter',
  'Esc',
  'Workspace',
  'input',
])

function productionFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : productionFiles(path)
    return extname(entry.name) === '.vue' ? [path] : []
  })
}

function hasUnapprovedEnglish(value: string): boolean {
  const words = value.match(/[A-Za-z][A-Za-z0-9-]*/g) ?? []
  return words.some(
    (word) => word.length > 1 && !allowedTokens.has(word) && !/^\w+:\/\//.test(value),
  )
}

function visibleStrings(source: string): Array<{ line: number; value: string }> {
  const templateStart = source.indexOf('<template')
  const templateEnd = source.indexOf('</template>')
  if (templateStart < 0 || templateEnd < 0) return []
  const template = source.slice(templateStart, templateEnd)
  const matches: Array<{ index: number; value: string }> = []
  const patterns = [
    />\s*([^<>{}\n]*[A-Za-z][^<>{}\n]*)\s*</g,
    /(?<!:)(?:placeholder|title|aria-label|alt|empty-text|loading-text)=["']([^"']*[A-Za-z][^"']*)["']/g,
  ]
  for (const pattern of patterns) {
    for (const match of template.matchAll(pattern)) {
      const value = match[1].trim()
      if (
        !/[=?()`]|\|\||\.value/.test(value) &&
        !/^[a-z][A-Za-z.]*$/.test(value) &&
        value.length > 1
      ) {
        matches.push({ index: templateStart + (match.index ?? 0), value })
      }
    }
  }
  return matches.map((match) => ({
    line: source.slice(0, match.index).split('\n').length,
    value: match.value,
  }))
}

describe('简体中文界面契约', () => {
  it('translates transport failures while preserving business errors', () => {
    expect(localizeRequestError('Network Error')).toBe('网络连接失败，请检查网络后重试')
    expect(localizeRequestError('Failed to fetch')).toBe('网络连接失败，请检查网络后重试')
    expect(localizeRequestError('timeout of 30000ms exceeded')).toBe('请求超时，请稍后重试')
    expect(localizeRequestError('没有权限')).toBe('没有权限')
  })
  it('covers the reliable workflow and approval states', () => {
    for (const state of [
      'DISPATCHING',
      'WAITING',
      'APPROVAL_REQUIRED',
      'SUCCEEDED',
      'UNKNOWN',
      'APPROVED',
      'REJECTED',
      'INVALIDATED',
    ]) {
      expect(localizeStatus(state)).not.toBe(state)
    }
  })
  it('将已知运行状态显示为中文并保留未知动态值', () => {
    expect(localizeStatus('RUNNING')).toBe('运行中')
    expect(localizeStatus('custom-provider-state')).toBe('custom-provider-state')
  })

  it('生产界面不包含未批准的英文静态文案', () => {
    const violations = productionFiles(sourceRoot).flatMap((file) => {
      const source = readFileSync(file, 'utf8')
      return visibleStrings(source)
        .filter((item) => hasUnapprovedEnglish(item.value))
        .map((item) => `${relative(process.cwd(), file)}:${item.line}: ${item.value}`)
    })

    expect(violations, violations.join('\n')).toEqual([])
  })
})

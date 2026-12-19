import { readdirSync, readFileSync } from 'node:fs'
import { extname, join, relative } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { localizeRequestError, localizeStatus } from '../zh-CN'

const sourceRoot = join(process.cwd(), 'src')

const allowedTokens = new Set([
  'AI',
  'API',
  'AST',
  'Act',
  'Agent',
  'Attempt',
  'BMP',
  'CPU',
  'ChromaDB',
  'Cmd',
  'Cron',
  'Ctrl',
  'DELETE',
  'DOC',
  'DOCX',
  'Delta',
  'ESC',
  'Endpoint',
  'Enter',
  'Esc',
  'GET',
  'Gateway',
  'HTTP',
  'Handler',
  'ID',
  'JPEG',
  'JPG',
  'JSON',
  'KB',
  'LLM',
  'Latency',
  'MCP',
  'MD',
  'Manifest',
  'Markdown',
  'MeiliSearch',
  'Mermaid',
  'MinIO',
  'MySQL',
  'Neo4j',
  'OAuth',
  'OCR',
  'OpenAI',
  'PATCH',
  'PDF',
  'PNG',
  'POST',
  'PUT',
  'Plugin',
  'Prompt',
  'Provider',
  'RAG',
  'RAM',
  'Redis',
  'Request',
  'Run',
  'SSE',
  'Schema',
  'Score',
  'Secret',
  'Sheet',
  'Shift',
  'TIF',
  'TIFF',
  'TXT',
  'Team',
  'Think',
  'Token',
  'Tokens',
  'Trace',
  'URL',
  'USD',
  'UUID',
  'WebP',
  'Webhook',
  'Workflow',
  'Workspace',
  'XLS',
  'XLSX',
  'Runtime',
  'input',
  'ms',
  'offset',
])

const USER_VISIBLE_ATTRS = new Set([
  'placeholder',
  'title',
  'aria-label',
  'alt',
  'emptyText',
  'emptyTitle',
  'emptyDescription',
  'label',
  'confirmText',
  'cancelText',
])

function productionTsxFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : productionTsxFiles(path)
    return extname(entry.name) === '.tsx' ? [path] : []
  })
}

function isIgnorableTechnicalLiteral(value: string): boolean {
  if (/^\w+:\/\//.test(value)) return true
  if (/^\/[a-z0-9/_-]+$/i.test(value)) return true
  if (/^[a-z][a-z0-9._-]*$/.test(value)) return true
  return false
}

function hasUnapprovedEnglish(value: string): boolean {
  if (isIgnorableTechnicalLiteral(value)) return false
  const words = value.match(/[A-Za-z][A-Za-z0-9-]*/g) ?? []
  return words.some((word) => word.length > 1 && !allowedTokens.has(word))
}

function visibleStrings(filePath: string, source: string): Array<{ line: number; value: string }> {
  const sf = ts.createSourceFile(filePath, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const results: Array<{ line: number; value: string }> = []

  function record(pos: number, raw: string) {
    const value = raw.replace(/\s+/g, ' ').trim()
    if (value.length > 1 && /[A-Za-z]/.test(value)) {
      const line = sf.getLineAndCharacterOfPosition(pos).line + 1
      results.push({ line, value })
    }
  }

  function visit(node: ts.Node) {
    if (ts.isJsxText(node)) {
      record(node.getStart(sf), node.getText(sf))
    } else if (ts.isJsxAttribute(node)) {
      const attrName = node.name.getText(sf)
      if (USER_VISIBLE_ATTRS.has(attrName) && node.initializer) {
        if (ts.isStringLiteral(node.initializer)) {
          record(node.initializer.getStart(sf), node.initializer.text)
        } else if (
          ts.isJsxExpression(node.initializer) &&
          node.initializer.expression &&
          ts.isStringLiteral(node.initializer.expression)
        ) {
          record(node.initializer.expression.getStart(sf), node.initializer.expression.text)
        }
      }
    }
    ts.forEachChild(node, visit)
  }

  visit(sf)
  return results
}

describe('简体中文界面契约', () => {
  it('translates transport failures while preserving business errors', () => {
    expect(localizeRequestError('Network Error')).toBe('网络连接失败，请检查网络后重试')
    expect(localizeRequestError('Failed to fetch')).toBe('网络连接失败，请检查网络后重试')
    expect(localizeRequestError('timeout of 30000ms exceeded')).toBe('请求超时，请稍后重试')
    expect(localizeRequestError('没有权限')).toBe('没有权限')
  })

  it('covers operational, workflow, and approval states', () => {
    for (const state of [
      'UP',
      'DOWN',
      'DONE',
      'PENDING',
      'PROCESSING',
      'FAILED',
      'SUCCEEDED',
      'SUCCESS',
      'RUNNING',
      'DISPATCHING',
      'WAITING',
      'APPROVAL_REQUIRED',
      'COMPLETED',
      'CANCELED',
      'UNKNOWN',
      'APPROVED',
      'REJECTED',
      'INVALIDATED',
      'ENABLED',
      'DISABLED',
    ]) {
      expect(localizeStatus(state)).not.toBe(state)
    }
  })

  it('将已知运行状态显示为中文并保留未知动态值', () => {
    expect(localizeStatus('RUNNING')).toBe('运行中')
    expect(localizeStatus('done')).toBe('已完成')
    expect(localizeStatus('custom-provider-state')).toBe('custom-provider-state')
  })

  it('生产 TSX 界面不包含未批准的英文静态文案', () => {
    const files = productionTsxFiles(sourceRoot)
    expect(files.length).toBeGreaterThan(20)

    const violations = files.flatMap((file) => {
      const source = readFileSync(file, 'utf8')
      return visibleStrings(file, source)
        .filter((item) => hasUnapprovedEnglish(item.value))
        .map((item) => `${relative(process.cwd(), file)}:${item.line}: ${item.value}`)
    })

    expect(violations, violations.join('\n')).toEqual([])
  })
})

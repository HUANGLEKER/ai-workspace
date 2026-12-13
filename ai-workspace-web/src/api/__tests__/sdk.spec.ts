import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = resolve(__dirname, '../../..')

describe('SDK/OpenAPI assets', () => {
  it('documents reliable Workflow routes, accepted responses and replay cursors', () => {
    const spec = readFileSync(resolve(root, '../openapi/ai-workspace.v1.yaml'), 'utf-8').replace(
      /\r\n/g,
      '\n',
    )
    for (const path of [
      '/api/workflow/{workflowId}/run',
      '/api/workflow/run/{runId}',
      '/api/workflow/run/{runId}/steps',
      '/api/workflow/run/{runId}/cancel',
      '/api/workflow/run/{runId}/events',
      '/api/workflow/approval/{approvalId}/approve',
      '/api/workflow/approval/{approvalId}/reject',
    ])
      expect(spec).toContain(`  ${path}:`)
    expect(spec).toContain('name: Idempotency-Key\n')
    expect(spec).toContain("'202':")
    expect(spec).toContain(
      'enum: [PENDING, DISPATCHING, RUNNING, WAITING, APPROVAL_REQUIRED, SUCCEEDED, FAILED, UNKNOWN, CANCELLED]',
    )
    expect(spec).toContain('text/event-stream:')
    expect(spec).toContain('name: Last-Event-ID')
  })
  it('OpenAPI spec 覆盖 Sprint 16 plugin 和 webhook API', () => {
    const spec = readFileSync(resolve(root, '../openapi/ai-workspace.v1.yaml'), 'utf-8')
    expect(spec).toContain('/api/plugin/import')
    expect(spec).toContain('/api/webhook/trigger/{path}')
    expect(spec).toContain('WebhookEndpoint')
  })

  it('SDK 生成脚本使用 openapi-generator', () => {
    const ps = readFileSync(resolve(root, '../scripts/generate-sdk.ps1'), 'utf-8')
    const sh = readFileSync(resolve(root, '../scripts/generate-sdk.sh'), 'utf-8')
    expect(ps).toContain('openapi-generator-cli')
    expect(sh).toContain('openapi-generator-cli')
  })

  it('提供 OpenAPI 契约校验入口', () => {
    const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf-8'))
    expect(pkg.scripts['openapi:check']).toBe('node ../scripts/check-openapi-contract.mjs')

    const output = execFileSync(
      process.execPath,
      [resolve(root, '../scripts/check-openapi-contract.mjs')],
      {
        cwd: root,
        encoding: 'utf-8',
      },
    )
    expect(output).toContain('OpenAPI contract check passed')
  })
})

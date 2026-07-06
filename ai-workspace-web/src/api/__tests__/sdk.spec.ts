import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const root = resolve(__dirname, '../../..')

describe('SDK/OpenAPI assets', () => {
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
})

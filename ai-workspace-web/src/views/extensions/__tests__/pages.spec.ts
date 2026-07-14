import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = resolve(__dirname, '../..')
const source = (page: string) => readFileSync(resolve(root, page, 'index.vue'), 'utf8')

describe('extension pages mutation and secret contracts', () => {
  it('routes every page mutation through a stable keyed guard', () => {
    expect(source('tool')).toMatch(/mutations\.run\('tool:save'/)
    expect(source('tool')).toMatch(/mutations\.run\(`tool:delete:\$\{id\}`/)
    expect(source('plugin')).toMatch(/mutations\.run\('plugin:import'/)
    expect(source('plugin')).toMatch(/mutations\.run\(`plugin:delete:\$\{id\}`/)
    expect(source('mcp')).toMatch(/mutations\.run\('mcp:save'/)
    expect(source('mcp')).toMatch(/mutations\.run\(`mcp:delete:\$\{id\}`/)
    expect(source('mcp')).toMatch(/mutations\.run\(`mcp:test:\$\{id\}`/)
    expect(source('webhook')).toMatch(/mutations\.run\('webhook:create'/)
    expect(source('webhook')).toMatch(/mutations\.run\(`webhook:delete:\$\{id\}`/)
  })

  it('renders webhook secret only as a new password input', () => {
    const webhook = source('webhook')
    expect(webhook).toMatch(/v-model="form\.secret" type="password" autocomplete="new-password"/)
    expect(webhook).not.toMatch(/cell-secret/)
  })
})

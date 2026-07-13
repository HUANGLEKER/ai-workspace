import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const specPath = resolve(root, 'openapi/ai-workspace.v1.yaml')
const psScriptPath = resolve(root, 'scripts/generate-sdk.ps1')
const shScriptPath = resolve(root, 'scripts/generate-sdk.sh')

const spec = readFileSync(specPath, 'utf-8')
const psScript = readFileSync(psScriptPath, 'utf-8')
const shScript = readFileSync(shScriptPath, 'utf-8')

const requiredPaths = [
  '/api/plugin/list',
  '/api/plugin/{id}',
  '/api/plugin/import',
  '/api/webhook/endpoint/list',
  '/api/webhook/endpoint/add',
  '/api/webhook/endpoint/{id}',
  '/api/webhook/event/page',
  '/api/webhook/trigger/{path}',
  '/api/dashboard/stats',
  '/api/dashboard/workspace',
]

const requiredSchemas = [
  'PluginManifest',
  'WebhookEndpoint',
  'DashboardStats',
  'DashboardWorkspace',
  'DashboardStatsResponse',
  'DashboardWorkspaceResponse',
  'DashboardKPI',
  'DashboardRecentItem',
  'DashboardActivity',
  'DashboardSystemStatus',
]

function assertContains(content, needle, label) {
  if (!content.includes(needle)) {
    throw new Error(`${label} missing ${needle}`)
  }
}

for (const path of requiredPaths) {
  assertContains(spec, `  ${path}:`, 'OpenAPI spec')
}

for (const schema of requiredSchemas) {
  assertContains(spec, `    ${schema}:`, 'OpenAPI schemas')
}

assertContains(spec, 'required: [resourceId, type, title, occurredAt, path]', 'DashboardActivity schema')
assertContains(spec, 'resourceId: { type: integer, format: int64 }', 'DashboardActivity schema')

assertContains(psScript, 'openapi/ai-workspace.v1.yaml', 'PowerShell SDK script')
assertContains(shScript, 'openapi/ai-workspace.v1.yaml', 'Bash SDK script')

console.log(`OpenAPI contract check passed: ${requiredPaths.length} paths, ${requiredSchemas.length} schemas`)

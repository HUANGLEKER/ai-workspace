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
  '/api/memory/{id}/enable',
  '/api/memory/extract', '/api/observability/calls/page', '/api/observability/cost/summary', '/api/observability/models/ranking', '/api/observability/audit/page',
  '/api/eval/experiment/{id}/compare',
  '/api/chat/send',
  '/api/rag/chat',
  '/api/chat/session/{id}/messages',
  '/api/rag/session/{id}/messages',
  '/api/agent/{id}/run/stream',
  '/api/chat/session/{id}/messages/{messageId}',
  '/api/rag/session/{id}/messages/{messageId}',
  '/api/agent/team/{id}/run',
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
  '/api/workflow/{workflowId}/run',
  '/api/workflow/run/{runId}',
  '/api/workflow/run/{runId}/steps',
  '/api/workflow/run/{runId}/cancel',
  '/api/workflow/run/{runId}/events',
  '/api/workflow/run/page',
  '/api/workflow/run/{runId}/retry',
  '/api/workflow/approval/list',
  '/api/workflow/approval/{approvalId}/approve',
  '/api/workflow/approval/{approvalId}/reject',
]

const requiredSchemas = [
  'ConversationMessage',
  'MemoryExtractInput', 'LLMCallLog', 'KnownCostSummary', 'ConversationMessageUsage',
  'ConversationMessageIds', 'ConversationResult', 'AgentTeamExecution', 'EvaluationUsageSummary', 'EvaluationTokenComparison',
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
  'WorkflowRunStatus',
  'WorkflowRunAccepted',
  'WorkflowRunAcceptedResponse',
  'WorkflowRun',
  'WorkflowRunResponse',
  'WorkflowRunStep',
  'WorkflowRunEvent',
  'WorkflowApproval',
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

assertContains(spec, 'todayTokensIncomplete: { type: boolean', 'DashboardStats schema')
assertContains(spec, 'tokenTotalIncomplete: { type: boolean', 'DashboardStats schema')
assertContains(spec, 'incomplete: { type: boolean, default: false }', 'DashboardKPI schema')
assertContains(spec, 'required: [resourceId, type, title, occurredAt, path]', 'DashboardActivity schema')
assertContains(spec, 'resourceId: { type: integer, format: int64 }', 'DashboardActivity schema')
const evalCompare = spec.split('    EvaluationTokenComparison:')[1]?.split('    WorkflowRunStatus:')[0] || ''
assertContains(evalCompare, 'comparisonOutcome: { type: string, enum: [EXPERIMENT, BASELINE, TIE, INCONCLUSIVE] }', 'EvaluationTokenComparison outcome')
assertContains(evalCompare, 'betterExperimentId: { type: integer, format: int64, nullable: true', 'EvaluationTokenComparison betterExperimentId nullable')
assertContains(evalCompare, 'scoreDelta: { type: number, nullable: true', 'EvaluationTokenComparison scoreDelta nullable')
assertContains(evalCompare, 'latencyDeltaMs: { type: number, nullable: true', 'EvaluationTokenComparison latencyDeltaMs nullable')

const workflowStart = spec.split('  /api/workflow/{workflowId}/run:')[1]?.split('\n  /api/')[0] || ''
assertContains(workflowStart, "'202':", 'Workflow start response')
if (!/name: Idempotency-Key\s+in: header\s+required: true/.test(workflowStart)) {
  throw new Error('Workflow start must require Idempotency-Key')
}
const workflowEvents = spec.split('  /api/workflow/run/{runId}/events:')[1]?.split('\n  /api/')[0] || ''
assertContains(workflowEvents, 'text/event-stream:', 'Workflow events response')
assertContains(workflowEvents, 'name: Last-Event-ID', 'Workflow replay cursor')
assertContains(spec, 'enum: [PENDING, DISPATCHING, RUNNING, WAITING, APPROVAL_REQUIRED, SUCCEEDED, FAILED, UNKNOWN, CANCELLED]', 'Workflow status vocabulary')
assertContains(spec, 'promptTokens: { type: integer, format: int64, nullable: true }', 'Nullable usage')
assertContains(spec, 'cost: { type: number, nullable: true }', 'Nullable cost')
assertContains(spec, 'tokenCount: { type: integer, nullable: true }', 'Nullable message usage')
const history = spec.split('    ConversationMessage:')[1]?.split('    ConversationMessageUsage:')[0] || ''
assertContains(history, 'replyToMessageId: { type: integer, format: int64', 'Persisted question link')
const trigger = spec.split('  /api/webhook/trigger/{path}:')[1]?.split('\ncomponents:')[0] || ''
for (const name of ['Timestamp', 'Event-ID']) {
  if (!new RegExp(`name: X-AI-Workspace-${name}\\s+in: header\\s+required: true`).test(trigger)) {
    throw new Error(`Webhook must require X-AI-Workspace-${name}`)
  }
}
if (!/security:\s+- workspaceSignature: \[\]\s+- webhookSignature: \[\]\s+tags:/.test(trigger)) {
  throw new Error('Webhook requires a signature using either supported header')
}
for (const [scheme, header] of [['workspaceSignature', 'X-AI-Workspace-Signature'], ['webhookSignature', 'X-Webhook-Signature']]) {
  const definition = spec.split('  securitySchemes:')[1]?.split(`    ${scheme}:`)[1]?.split(/\n    \w/)[0] || ''
  for (const field of ['type: apiKey', 'in: header', `name: ${header}`]) assertContains(definition, field, scheme)
}
const summary = spec.split('    KnownCostSummary:')[1]?.split(/\n    \w/)[0] || ''
for (const field of ['unknownCalls', 'totalCalls', 'promptTokens', 'completionTokens', 'avgLatencyMs', 'failedCalls']) {
  assertContains(summary, `        ${field}:`, 'Cost summary')
}
// Catch broken local refs before SDK generation, without requiring a generator installation.
for (const match of spec.matchAll(/\$ref:\s*['"]#\/components\/(schemas|parameters|securitySchemes)\/([^'"\s]+)['"]/g)) {
  if (!spec.includes(`    ${match[2]}:`)) throw new Error(`Unresolved OpenAPI reference: ${match[0]}`)
}

assertContains(psScript, 'openapi/ai-workspace.v1.yaml', 'PowerShell SDK script')
assertContains(shScript, 'openapi/ai-workspace.v1.yaml', 'Bash SDK script')

console.log(`OpenAPI contract check passed: ${requiredPaths.length} paths, ${requiredSchemas.length} schemas`)

for (const path of ['/api/observability/calls/page', '/api/observability/cost/summary', '/api/observability/models/ranking', '/api/observability/audit/page']) {
  const section = spec.split(`  ${path}:`)[1]?.split('\n  /api/')[0] || ''
  assertContains(section, '#/components/parameters/ObservabilityFrom', path)
  assertContains(section, '#/components/parameters/ObservabilityTo', path)
}

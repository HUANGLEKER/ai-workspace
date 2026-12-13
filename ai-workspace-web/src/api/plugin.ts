/**
 * 插件平台 API。
 *
 * Sprint 16A 支持导入 Plugin Manifest，并由后端生成 Tool Center 可用工具。
 */
import request from './request'

export interface PluginManifestAuth {
  type?: string
  fields?: string[]
}

export interface PluginManifestParam {
  name: string
  type?: string
  required?: boolean
  description?: string
}

export interface PluginManifestTool {
  name: string
  description?: string
  method?: string
  url: string
  headers?: Record<string, string>
  params?: PluginManifestParam[]
  body?: Record<string, unknown>
}

export interface PluginManifestWebhook {
  event: string
  path: string
}

export interface PluginManifest {
  name: string
  version: string
  description?: string
  auth?: PluginManifestAuth
  tools: PluginManifestTool[]
  webhooks?: PluginManifestWebhook[]
}

export interface Plugin {
  id: number
  name: string
  version: string
  description?: string
  manifest: string
  status: number
  toolCount?: number
  createBy: number
  createTime?: string
}

export const listPlugins = () => request.get<unknown, Plugin[]>('/plugin/list')
export const getPlugin = (id: number) => request.get<unknown, Plugin>(`/plugin/${id}`)
export const importPluginManifest = (manifest: PluginManifest) =>
  request.post<unknown, Plugin>('/plugin/import', manifest, { silent: true } as never)
export const deletePlugin = (id: number) =>
  request.delete(`/plugin/${id}`, { silent: true } as never)

export function summarizeWorkspaceHealth(services: Array<{ status: string }>): boolean | undefined {
  if (services.length === 0) return undefined
  return services.every((service) => service.status === 'UP')
}

import { modelServiceHost, modelServiceLabel, type ModelServiceState } from '../../shared/modelService'

export interface ModelServiceInfo {
  /** Null when the host supplies the connection, which Desktop then does not manage. */
  id: string | null
  displayName: string
  endpoint: string
  host: string
  name: string
  state: ModelServiceState
}

export function readModelServiceInfo(listResult: unknown): ModelServiceInfo | null {
  const raw = (listResult as { modelService?: Record<string, unknown> | null } | null)?.modelService
  if (!raw || typeof raw.endpoint !== 'string') return null
  const displayName = typeof raw.displayName === 'string' ? raw.displayName.trim() : ''
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : null,
    displayName,
    endpoint: raw.endpoint,
    host: modelServiceHost(raw.endpoint) || raw.endpoint,
    name: modelServiceLabel({ displayName, endpoint: raw.endpoint }),
    state: raw.status === 'unavailable' || raw.status === 'unauthorized' ? raw.status : 'connected'
  }
}

export function providerServiceName(service: ModelServiceInfo | null, managedBy: unknown): string | undefined {
  return managedBy === 'modelService' && service?.id ? service.name : undefined
}

export function providerLabel({ displayName, serviceName }: { displayName: string; serviceName?: string }): string {
  return serviceName ? `${displayName} (${serviceName})` : displayName
}

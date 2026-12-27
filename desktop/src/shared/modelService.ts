import type { WorkspaceSetupProviderSummary } from './workspaceSetup'

export type ModelServiceState = 'connected' | 'unavailable' | 'unauthorized'

export interface ModelServiceConnection {
  id: string
  displayName: string
  endpoint: string
}

export interface ModelServiceConnectRequest extends ModelServiceConnection {
  token: string
  replace?: boolean
}

export type ModelServiceErrorCode =
  | 'unauthorized'
  | 'unavailable'
  | 'anotherConnection'
  | 'invalidConnection'
  | 'notConnected'

export type ModelServiceResult =
  | {
      kind: 'success'
      connection: (ModelServiceConnection & { state: ModelServiceState }) | null
      providers: WorkspaceSetupProviderSummary[]
    }
  | { kind: 'error'; errorCode: ModelServiceErrorCode; errorMessage: string }

export function modelServiceHost(endpoint: string): string {
  try {
    return new URL(endpoint.trim()).host
  } catch {
    return ''
  }
}

export function validModelServiceAddress(endpoint: string): boolean {
  return /^https?:\/\//i.test(endpoint.trim()) && modelServiceHost(endpoint) !== ''
}

export function modelServiceLabel({ displayName, endpoint }: Pick<ModelServiceConnection, 'displayName' | 'endpoint'>): string {
  return displayName.trim() || modelServiceHost(endpoint) || endpoint
}

export function modelServiceId(endpoint: string): string {
  const address = endpoint.trim().replace(/^https?:\/\//i, '')
  return address.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'model-service'
}

export function suppliedByModelService(serviceId: string | null | undefined, providerId: string | null | undefined): boolean {
  return Boolean(serviceId && providerId?.toLowerCase().startsWith(`${serviceId.toLowerCase()}:`))
}

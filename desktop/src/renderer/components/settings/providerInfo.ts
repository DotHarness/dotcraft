import { tryNormalizeProviderProtocol } from '../../../shared/providerProtocols'
import { providerServiceName, readModelServiceInfo } from '../../utils/modelServiceInfo'

interface ProviderCapabilitiesWire {
  streamingChat?: boolean
  toolCalling?: boolean
  modelListing?: boolean
  tokenUsageReporting?: boolean
  cachedInputUsageReporting?: boolean
  promptCacheRequestShaping?: boolean
  extendedThinking?: boolean
  toolChoiceControls?: boolean
  rawMetadataPassthrough?: boolean
}

export interface ProviderInfoWire {
  backendSettings?: Record<string, import('@dotcraft/sdk/contracts').JsonValue>
  backendId?: string
  pluginId?: string
  id: string
  displayName: string
  protocol: string
  apiKey?: string | null
  managedBy?: string
  serviceName?: string
  isAuthenticated?: boolean
  hasApiKey: boolean
  webSearchBackend?: string
  endPoint: string
  networkTimeoutSeconds?: number | null
  supportsImageGeneration?: boolean
  capabilities?: ProviderCapabilitiesWire
  authMethod?: string
}

export function normalizeProviderList(value: unknown): ProviderInfoWire[] {
  const source = value != null && typeof value === 'object' ? value as { providers?: unknown } : {}
  if (!Array.isArray(source.providers)) return []
  const service = readModelServiceInfo(value)
  return source.providers
    .map((item): ProviderInfoWire | null => {
      if (item == null || typeof item !== 'object') return null
      const raw = item as Partial<ProviderInfoWire>
      const id = typeof raw.id === 'string' ? raw.id.trim() : ''
      if (!id) return null
      const rawAuthMethod = typeof raw.authMethod === 'string' ? raw.authMethod.trim() : ''
      return {
        id,
        backendSettings: raw.backendSettings,
        backendId: typeof raw.backendId === 'string' ? raw.backendId : undefined,
        pluginId: typeof raw.pluginId === 'string' && raw.pluginId ? raw.pluginId : undefined,
        displayName: typeof raw.displayName === 'string' && raw.displayName.trim() !== '' ? raw.displayName : id,
        protocol: raw.backendId && typeof raw.protocol === 'string'
          ? raw.protocol
          : tryNormalizeProviderProtocol(raw.protocol) ?? (typeof raw.protocol === 'string' ? raw.protocol.trim() : ''),
        apiKey: typeof raw.apiKey === 'string' ? raw.apiKey : null,
        managedBy: raw.managedBy,
        serviceName: providerServiceName(service, raw.managedBy),
        isAuthenticated: raw.isAuthenticated,
        hasApiKey: raw.hasApiKey === true,
        webSearchBackend: typeof raw.webSearchBackend === 'string' ? raw.webSearchBackend : undefined,
        endPoint: typeof raw.endPoint === 'string' ? raw.endPoint : '',
        networkTimeoutSeconds:
          typeof raw.networkTimeoutSeconds === 'number' && Number.isFinite(raw.networkTimeoutSeconds)
            ? raw.networkTimeoutSeconds
            : null,
        supportsImageGeneration: raw.supportsImageGeneration === true,
        capabilities: raw.capabilities,
        authMethod: normalizeAuthMethod(rawAuthMethod, typeof raw.backendId === 'string')
      }
    })
    .filter((item): item is ProviderInfoWire => item != null)
}

function normalizeAuthMethod(value: string, backend: boolean): string {
  if (value.toLowerCase() === 'chatgptoauth') return 'chatgptOAuth'
  if (backend) return value
  return 'apiKey'
}

import type { ProviderBackendInfo } from '@dotcraft/sdk/contracts'
import type { MessageKey } from '../../../../shared/locales'
import {
  defaultProviderEndpoint,
  normalizeProviderProtocol,
  OPENAI_CHAT_COMPLETIONS_PROTOCOL,
  OPENAI_RESPONSES_PROTOCOL,
  tryNormalizeProviderProtocol,
  DEFAULT_OPENAI_ENDPOINT,
  type DesktopProviderProtocol
} from '../../../../shared/providerProtocols'
import type { ProviderFields } from '../providerConfigWrites'
import type { ProviderInfoWire } from '../providerInfo'
import {
  API_KEY_METHOD,
  backendAuthMode,
  CHATGPT_METHOD,
  isOfficialEndpoint,
  presetConnection,
  providerPresetIdFor,
  sameEndpoint,
  type ProviderConnectionMode,
  type ProviderPreset,
  type ProviderPresetId
} from './providerPresets'

export interface ProviderDraft {
  backendSettings?: Record<string, import('@dotcraft/sdk/contracts').JsonValue>
  /** Editor-only: the preset the user chose, so overriding an endpoint does not move the provider to another preset. */
  preset: ProviderPresetId
  displayName: string
  protocol: string
  backendId: string | null
  apiKey: string
  keepApiKey: boolean
  endPoint: string
  authMethod: string
  supportsImageGeneration: boolean
  supportsImageGenerationTouched: boolean
}

export type ProviderEditorId = string | '__new__' | '__service__' | null

type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string

export function createProviderDraft(): ProviderDraft {
  return withDefaultImageGenerationSupport({
    preset: 'openai',
    displayName: '',
    protocol: OPENAI_RESPONSES_PROTOCOL,
    backendId: null,
    apiKey: '',
    keepApiKey: false,
    endPoint: DEFAULT_OPENAI_ENDPOINT,
    authMethod: API_KEY_METHOD,
    supportsImageGeneration: false,
    supportsImageGenerationTouched: false
  })
}

export function providerDraftFromInfo(provider: ProviderInfoWire): ProviderDraft {
  return {
    preset: providerPresetIdFor(provider),
    backendSettings: provider.backendSettings,
    displayName: provider.displayName,
    protocol: provider.backendId ? provider.protocol : normalizeProviderProtocol(provider.protocol),
    backendId: provider.backendId ?? null,
    apiKey: '',
    keepApiKey: provider.hasApiKey,
    endPoint: provider.endPoint ?? '',
    authMethod: provider.authMethod ?? API_KEY_METHOD,
    supportsImageGeneration: !provider.backendId && provider.supportsImageGeneration === true,
    supportsImageGenerationTouched: !provider.backendId
  }
}

export function applyProviderPreset(draft: ProviderDraft, preset: ProviderPreset): ProviderDraft {
  const connection = presetConnection(preset)
  const custom = preset.id === 'custom'
  const carriesKey = !draft.backendId && draft.authMethod === API_KEY_METHOD &&
    !preset.backendId && connection.authMethod === API_KEY_METHOD
  return withDefaultImageGenerationSupport({
    ...draft,
    preset: preset.id,
    backendId: connection.backendId,
    protocol: custom ? tryNormalizeProviderProtocol(draft.backendId ? '' : draft.protocol) ?? connection.protocol : connection.protocol,
    authMethod: connection.authMethod,
    endPoint: custom
      ? draft.backendId || isOfficialEndpoint(draft.endPoint) ? '' : draft.endPoint
      : connection.endPoint,
    apiKey: carriesKey ? draft.apiKey : '',
    keepApiKey: carriesKey && draft.keepApiKey,
    backendSettings: preset.backendId ? {} : draft.backendSettings
  })
}

export function applyProviderAuthMethod(draft: ProviderDraft, preset: ProviderPreset, method: string): ProviderDraft {
  const connection = presetConnection(preset, method)
  if (connection.authMethod === draft.authMethod) return draft
  return { ...draft, authMethod: connection.authMethod, apiKey: '', keepApiKey: false }
}

export function applyProviderApiFormat(draft: ProviderDraft, protocol: DesktopProviderProtocol): ProviderDraft {
  return withDefaultImageGenerationSupport({ ...draft, protocol })
}

export function providerConnectionMode(
  draft: Pick<ProviderDraft, 'backendId' | 'authMethod'>,
  backends: readonly ProviderBackendInfo[]
): ProviderConnectionMode {
  if (!draft.backendId) return draft.authMethod === CHATGPT_METHOD ? 'signIn' : 'apiKey'
  const backend = backends.find((candidate) => candidate.id === draft.backendId)
  if (!backend) return 'signIn'
  return backendAuthMode(backend.id, backend.authenticationMethods.find((candidate) => candidate.id === draft.authMethod))
}

export function canConfigureImageGeneration(draft: Pick<ProviderDraft, 'backendId' | 'protocol' | 'authMethod'>): boolean {
  if (draft.backendId) return false
  return isOpenAIFamilyProtocol(draft.protocol) || draft.authMethod === CHATGPT_METHOD
}

export function withDefaultImageGenerationSupport(draft: ProviderDraft): ProviderDraft {
  if (draft.supportsImageGenerationTouched) return draft
  return { ...draft, supportsImageGeneration: defaultImageGenerationSupport(draft) }
}

export function providerFieldsFromDraft(draft: ProviderDraft): ProviderFields {
  return {
    displayName: draft.displayName.trim(),
    protocol: draft.protocol,
    backendId: draft.backendId,
    backendSettings: draft.backendSettings,
    authMethod: draft.authMethod,
    apiKey: usesStoredApiKey(draft) ? null : draft.apiKey.trim(),
    endPoint: draft.endPoint.trim(),
    supportsImageGeneration: canConfigureImageGeneration(draft) ? draft.supportsImageGeneration : null
  }
}

export function usesStoredApiKey(draft: Pick<ProviderDraft, 'apiKey' | 'keepApiKey'>): boolean {
  return draft.keepApiKey && draft.apiKey.trim() === ''
}

export function providerHasUnsupportedProtocol(provider: Pick<ProviderInfoWire, 'backendId' | 'protocol'>): boolean {
  return !provider.backendId && tryNormalizeProviderProtocol(provider.protocol) === null
}

export function providerUsable(provider: ProviderInfoWire): boolean {
  if (providerHasUnsupportedProtocol(provider)) return false
  if (provider.isAuthenticated !== undefined) return provider.isAuthenticated === true
  if (provider.managedBy === 'modelService' || provider.backendId) return true
  return provider.hasApiKey
}

export function providerProblem(
  provider: ProviderInfoWire,
  backends: readonly ProviderBackendInfo[] | null,
  t: Translate
): string | null {
  if (providerHasUnsupportedProtocol(provider)) {
    return t('settings.llm.providerProtocolUnsupported', { protocol: provider.protocol || 'unknown' })
  }
  if (provider.managedBy === 'modelService') {
    return provider.isAuthenticated === false ? t('settings.llm.serviceAuthenticationRequired') : null
  }
  if (provider.backendId) {
    if (backends && !backends.some((backend) => backend.id === provider.backendId)) {
      return t('settings.llm.providerBackendUnavailable')
    }
    return provider.isAuthenticated === false ? t('settings.llm.providerNotSignedIn') : null
  }
  if (provider.authMethod === CHATGPT_METHOD) {
    return provider.isAuthenticated === true ? null : t('settings.llm.providerChatGptNotSignedIn')
  }
  return provider.hasApiKey ? null : t('settings.llm.providerKeyMissing')
}

export function providerDetails(
  provider: ProviderInfoWire,
  backends: readonly ProviderBackendInfo[] | null,
  t: Translate
): string {
  const backend = provider.backendId ? backends?.find((candidate) => candidate.id === provider.backendId) : null
  const preset = providerPresetIdFor(provider)
  const formatLabel = providerHasUnsupportedProtocol(provider)
    ? t('settings.llm.providerProtocolUnsupported', { protocol: provider.protocol || 'unknown' })
    : preset === 'custom'
      ? t(`providerPreset.format.${normalizeProviderProtocol(provider.protocol)}`)
      : t(`providerPreset.${preset as 'chatgpt' | 'openai' | 'anthropic' | 'deepseek'}`)
  return [
    provider.backendId
      ? backend?.displayName ?? provider.backendId
      : formatLabel,
    provider.endPoint.trim() || null
  ].filter(Boolean).join(' · ')
}

function isOpenAIFamilyProtocol(protocol: string): boolean {
  return protocol === OPENAI_RESPONSES_PROTOCOL || protocol === OPENAI_CHAT_COMPLETIONS_PROTOCOL
}

function defaultImageGenerationSupport(draft: Pick<ProviderDraft, 'backendId' | 'protocol' | 'authMethod' | 'endPoint'>): boolean {
  if (draft.backendId) return false
  if (draft.authMethod === CHATGPT_METHOD) return true
  const protocol = tryNormalizeProviderProtocol(draft.protocol)
  if (!protocol || !isOpenAIFamilyProtocol(protocol)) return false
  return sameEndpoint(draft.endPoint.trim() || defaultProviderEndpoint(protocol), DEFAULT_OPENAI_ENDPOINT)
}

export function draftBuiltInProtocol(draft: Pick<ProviderDraft, 'protocol'>): DesktopProviderProtocol {
  return normalizeProviderProtocol(draft.protocol)
}

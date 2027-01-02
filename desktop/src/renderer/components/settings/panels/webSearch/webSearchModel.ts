import type { ProviderInfoWire } from '../../providerInfo'

export function isSecretStored(value: unknown): boolean {
  return typeof value === 'string' && value !== ''
}

export function normalizeSearchProvider(
  value: unknown
): 'Auto' | 'Exa' | 'Bing' | 'DeepSeek' | 'ChatGPT' | 'Keenable' | 'TinySearch' | 'Automatio' {
  switch (typeof value === 'string' ? value.toLowerCase() : '') {
    case 'exa':
      return 'Exa'
    case 'bing':
      return 'Bing'
    case 'deepseek':
      return 'DeepSeek'
    case 'chatgpt':
      return 'ChatGPT'
    case 'keenable':
      return 'Keenable'
    case 'tinysearch':
      return 'TinySearch'
    case 'automatio':
      return 'Automatio'
    default:
      return 'Auto'
  }
}

export function hasSignedInChatGpt(providers: ProviderInfoWire[]): boolean {
  return providers.some(
    (provider) => provider.authMethod === 'chatgptOAuth' && provider.isAuthenticated === true
  )
}

export function canProviderSearchDeepSeek(provider: ProviderInfoWire): boolean {
  return provider.webSearchBackend === 'deepseek'
}

export function isSearchProviderAuthenticated(
  provider: ProviderInfoWire
): boolean {
  return provider.managedBy === 'modelService'
    ? provider.isAuthenticated === true
    : provider.hasApiKey
}

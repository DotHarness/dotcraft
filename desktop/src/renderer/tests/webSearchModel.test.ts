import { describe, expect, it } from 'vitest'

import {
  canProviderSearchDeepSeek,
  isSearchProviderAuthenticated,
  normalizeSearchProvider
} from '../components/settings/panels/webSearch/webSearchModel'
import { normalizeProviderList } from '../components/settings/providerInfo'

describe('search provider selection', () => {
  it('keeps Keenable only when it is stored explicitly', () => {
    expect(normalizeSearchProvider('Keenable')).toBe('Keenable')
    expect(normalizeSearchProvider('keenable')).toBe('Keenable')
    expect(normalizeSearchProvider('Auto')).toBe('Auto')
    expect(normalizeSearchProvider(undefined)).toBe('Auto')
  })

  it('keeps TinySearch only when it is stored explicitly', () => {
    expect(normalizeSearchProvider('TinySearch')).toBe('TinySearch')
    expect(normalizeSearchProvider('tinysearch')).toBe('TinySearch')
  })

  it('keeps Automatio only when it is stored explicitly', () => {
    expect(normalizeSearchProvider('Automatio')).toBe('Automatio')
    expect(normalizeSearchProvider('automatio')).toBe('Automatio')
  })
})

describe('search provider metadata', () => {
  it('uses server capabilities instead of guessing from provider or model names', () => {
    const [legacy, supported, unauthenticated] = normalizeProviderList({
      providers: [
        { id: 'deepseek', hasApiKey: true },
        {
          id: 'account',
          webSearchBackend: 'deepseek',
          managedBy: 'modelService',
          isAuthenticated: true
        },
        {
          id: 'expired',
          webSearchBackend: 'deepseek',
          managedBy: 'modelService',
          isAuthenticated: false
        }
      ]
    })
    expect(canProviderSearchDeepSeek(legacy)).toBe(false)
    expect(canProviderSearchDeepSeek(supported)).toBe(true)
    expect(isSearchProviderAuthenticated(supported)).toBe(true)
    expect(isSearchProviderAuthenticated(unauthenticated)).toBe(false)
  })
})

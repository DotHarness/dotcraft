import { describe, expect, it } from 'vitest'
import type { ProviderBackendInfo } from '@dotcraft/sdk/contracts'
import { translate } from '../../shared/locales'
import {
  applyProviderAuthMethod,
  applyProviderPreset,
  createProviderDraft,
  providerConnectionMode,
  providerDraftFromInfo,
  providerFieldsFromDraft,
  providerProblem,
  providerUsable,
  withDefaultImageGenerationSupport
} from '../components/settings/providers/providerDraft'
import {
  BUILT_IN_BACKENDS,
  findProviderPreset,
  newProviderIdentity,
  providerPresetIdFor,
  providerPresetMark,
  providerPresets,
  type ProviderPresetId
} from '../components/settings/providers/providerPresets'
import { providerCreateValue } from '../components/settings/providerConfigWrites'
import { normalizeProviderList, type ProviderInfoWire } from '../components/settings/providerInfo'

const t = (key: Parameters<typeof translate>[1], vars?: Record<string, string | number>): string => translate('en', key, vars)
const plugin: ProviderBackendInfo = {
  id: 'plugin', displayName: 'Plugin', defaultProtocol: 'plugin-protocol', protocols: ['plugin-protocol'],
  authenticationMethods: [{ id: 'apiKey', displayName: 'API key', kind: 'apiKey' }]
}
const presets = providerPresets([...BUILT_IN_BACKENDS, plugin], t)
const preset = (id: ProviderPresetId) => findProviderPreset(presets, id)!

function saved(overrides: Partial<ProviderInfoWire>): ProviderInfoWire {
  return { id: 'p', displayName: 'P', protocol: 'openai-responses', hasApiKey: true, endPoint: '', ...overrides }
}

describe('provider availability', () => {
  it('preserves unsupported protocols, marks only that provider unusable, and surfaces a warning', () => {
    const normalized = normalizeProviderList({
      providers: [
        { id: 'deepseek', displayName: 'DeepSeek', protocol: 'anthropic', hasApiKey: true, endPoint: 'https://api.deepseek.com/anthropic' },
        { id: 'openai', displayName: 'OpenAI', protocol: 'openai-responses', hasApiKey: true, endPoint: '' }
      ]
    })
    const deepseek = normalized.find((p) => p.id === 'deepseek')!
    const openai = normalized.find((p) => p.id === 'openai')!

    expect(deepseek.protocol).toBe('anthropic')
    expect(providerUsable(deepseek)).toBe(false)
    expect(providerProblem(deepseek, [], t)).toBe('Unsupported protocol (anthropic)')
    expect(providerPresetMark(deepseek)).toBeNull()

    expect(openai.protocol).toBe('openai-responses')
    expect(providerUsable(openai)).toBe(true)
    expect(providerProblem(openai, [], t)).toBeNull()
  })

  it('lets users select a service-managed native provider until authentication fails', () => {
    const provider = saved({ managedBy: 'modelService', hasApiKey: false })
    expect(providerUsable(provider)).toBe(true)
    expect(providerProblem(provider, null, t)).toBeNull()

    const signedOut = { ...provider, isAuthenticated: false }
    expect(providerUsable(signedOut)).toBe(false)
    expect(providerProblem(signedOut, null, t)).not.toBeNull()
  })
})

describe('provider presets', () => {
  it('maps saved providers to the preset that describes them', () => {
    expect(providerPresetIdFor(saved({ endPoint: 'https://api.openai.com/v1/' }))).toBe('openai')
    expect(providerPresetIdFor(saved({ protocol: 'anthropic-messages', endPoint: '' }))).toBe('anthropic')
    expect(providerPresetIdFor(saved({ protocol: 'google-interactions', endPoint: '' }))).toBe('google')
    expect(providerPresetIdFor(saved({ protocol: 'google-interactions', endPoint: 'https://generativelanguage.googleapis.com/v1/' }))).toBe('google')
    expect(providerPresetIdFor(saved({ authMethod: 'chatgptOAuth' }))).toBe('chatgpt')
    expect(providerPresetIdFor(saved({ backendId: 'openrouter', protocol: 'auto' }))).toBe('backend:openrouter')
    expect(providerPresetIdFor(saved({ protocol: 'openai-chat-completions', endPoint: 'https://api.openai.com/v1' }))).toBe('custom')
    expect(providerPresetIdFor(saved({ endPoint: 'https://api.deepseek.com' }))).toBe('custom')
    expect(providerPresetIdFor(saved({ protocol: 'anthropic-messages', endPoint: 'https://api.deepseek.com/anthropic/' }))).toBe('deepseek')
    expect(providerDraftFromInfo(saved({ endPoint: 'http://localhost:11434/v1' })).preset).toBe('custom')
  })

  it('marks providers by their preset, then by the API format of a custom endpoint', () => {
    expect(providerPresetMark(saved({ authMethod: 'chatgptOAuth' }))).toBe('openai')
    expect(providerPresetMark(saved({ backendId: 'openrouter', protocol: 'anthropic-messages' }))).toBe('openrouter')
    expect(providerPresetMark(saved({ protocol: 'anthropic-messages', endPoint: 'https://api.deepseek.com/anthropic' }))).toBe('deepseek')
    expect(providerPresetMark(saved({ protocol: 'anthropic-messages', endPoint: 'https://proxy.example/anthropic' }))).toBe('claude')
    expect(providerPresetMark(saved({ protocol: 'google-interactions', endPoint: '' }))).toBe('gemini')
    expect(providerPresetMark(saved({ protocol: 'google-interactions', endPoint: 'https://proxy.example/gemini' }))).toBe('gemini')
    expect(providerPresetMark(saved({ protocol: 'openai-chat-completions', endPoint: 'http://localhost:11434/v1' }))).toBe('openai')
    expect(providerPresetMark(saved({ backendId: 'review.local', protocol: 'review-local' }))).toBeNull()
  })

  it('writes the configuration of the chosen preset and method', () => {
    const providers = [{ id: 'openrouter', displayName: 'OpenRouter' }]
    const draft = applyProviderPreset(createProviderDraft(), preset('backend:openrouter'))
    const identity = newProviderIdentity(preset('backend:openrouter'), draft, providers)
    expect(identity).toEqual({ id: 'openrouter-2', displayName: 'OpenRouter 2' })
    expect(draft).toMatchObject({ backendId: 'openrouter', protocol: 'auto', authMethod: 'apiKey' })
    expect(providerConnectionMode(draft, BUILT_IN_BACKENDS)).toBe('apiKey')

    const signIn = applyProviderAuthMethod({ ...draft, apiKey: 'sk-or' }, preset('backend:openrouter'), 'openrouterOAuth')
    expect(providerConnectionMode(signIn, BUILT_IN_BACKENDS)).toBe('signIn')
    expect(providerCreateValue({ ...providerFieldsFromDraft(signIn), displayName: identity.displayName })).toEqual({
      Protocol: 'auto', DisplayName: 'OpenRouter 2', BackendId: 'openrouter', BackendSettings: {},
      EndPoint: 'https://openrouter.ai/api/v1', AuthMethod: 'openrouterOAuth'
    })
  })

  it('keeps names the user typed and drops official endpoints for custom services', () => {
    const named = { ...createProviderDraft(), displayName: 'Work', endPoint: 'https://api.openai.com/v1', apiKey: 'sk' }
    const custom = applyProviderPreset(named, preset('custom'))
    expect(custom).toMatchObject({ displayName: 'Work', backendId: null, protocol: 'openai-responses', endPoint: '', apiKey: 'sk' })
    const anthropic = applyProviderPreset(createProviderDraft(), preset('anthropic'))
    expect(anthropic).toMatchObject({ displayName: '', endPoint: 'https://api.anthropic.com' })
    const deepseek = applyProviderPreset(createProviderDraft(), preset('deepseek'))
    expect(deepseek).toMatchObject({ protocol: 'anthropic-messages', endPoint: 'https://api.deepseek.com/anthropic' })
  })

  it('names custom endpoints after their host until the user names them', () => {
    const endPoint = 'http://localhost:11434/v1'
    expect(newProviderIdentity(preset('custom'), { displayName: '', endPoint }, []))
      .toEqual({ id: 'localhost-11434', displayName: 'localhost:11434' })
    expect(newProviderIdentity(preset('custom'), { displayName: '本地模型', endPoint }, [{ id: 'provider', displayName: 'P' }]))
      .toEqual({ id: 'provider-2', displayName: '本地模型' })
  })

  it('recomputes image support when an image-capable backend becomes a custom provider', () => {
    const backend = providerDraftFromInfo(saved({
      backendId: 'plugin', protocol: 'plugin-protocol', hasApiKey: false, supportsImageGeneration: true
    }))
    const custom = applyProviderPreset(backend, preset('custom'))
    const edited = withDefaultImageGenerationSupport({ ...custom, endPoint: 'https://chat.example.com/v1' })
    expect(providerFieldsFromDraft(edited).supportsImageGeneration).toBe(false)
  })

  it('keeps a saved key while the field is blank, but never carries it to another backend', () => {
    const draft = providerDraftFromInfo(saved({ hasApiKey: true }))
    expect(providerFieldsFromDraft(draft).apiKey).toBeNull()
    expect(providerFieldsFromDraft({ ...draft, apiKey: ' sk-new ' }).apiKey).toBe('sk-new')
    expect(providerFieldsFromDraft(applyProviderPreset(draft, preset('backend:openrouter'))).apiKey).toBe('')
  })

  it('signs plugin backends in even when their method collects a key', () => {
    const draft = applyProviderPreset(createProviderDraft(), preset('backend:plugin'))
    expect(providerConnectionMode(draft, [plugin])).toBe('signIn')
  })

  it('resolves plugin backend icons and subtitles from backend descriptors and installed plugins', () => {
    const backends: ProviderBackendInfo[] = [
      ...BUILT_IN_BACKENDS,
      {
        id: 'acme-models',
        displayName: 'Acme Models',
        pluginId: 'acme-models',
        description: 'Custom backend subtitle',
        defaultProtocol: 'acme-cli',
        protocols: ['acme-cli'],
        authenticationMethods: [{ id: 'cli', displayName: 'CLI', kind: 'cli' }]
      },
      {
        id: 'short-desc',
        displayName: 'ShortDesc',
        pluginId: 'short-desc-plugin',
        defaultProtocol: 'proto',
        protocols: ['proto'],
        authenticationMethods: []
      },
      {
        id: 'plain-desc',
        displayName: 'PlainDesc',
        pluginId: 'plain-desc-plugin',
        defaultProtocol: 'proto',
        protocols: ['proto'],
        authenticationMethods: []
      },
      {
        id: 'fallback-only',
        displayName: 'Fallback',
        pluginId: 'missing-plugin',
        defaultProtocol: 'proto',
        protocols: ['proto'],
        authenticationMethods: []
      }
    ]
    const plugins = [
      {
        id: 'acme-models',
        installed: false,
        interface: { composerIconDataUrl: 'data:image/svg+xml,catalog', shortDescription: 'Catalog copy' }
      },
      {
        id: 'acme-models',
        installed: true,
        interface: {
          composerIconDataUrl: 'data:image/svg+xml,installed',
          logoDataUrl: 'data:image/svg+xml,logo',
          shortDescription: 'Plugin short description'
        }
      },
      {
        id: 'short-desc-plugin',
        installed: true,
        description: 'Longer plugin description',
        interface: {
          logoDataUrl: 'data:image/svg+xml,logo-only',
          shortDescription: 'Use your ShortDesc account'
        }
      },
      {
        id: 'plain-desc-plugin',
        installed: true,
        description: 'Plain plugin description'
      }
    ]
    const resolved = providerPresets(backends, t, plugins)
    expect(findProviderPreset(resolved, 'backend:acme-models')).toMatchObject({
      mark: null,
      iconUrl: 'data:image/svg+xml,installed',
      hint: 'Custom backend subtitle'
    })
    expect(findProviderPreset(resolved, 'backend:short-desc')).toMatchObject({
      mark: null,
      iconUrl: 'data:image/svg+xml,logo-only',
      hint: 'Use your ShortDesc account'
    })
    expect(findProviderPreset(resolved, 'backend:plain-desc')).toMatchObject({
      mark: null,
      iconUrl: null,
      hint: 'Plain plugin description'
    })
    expect(findProviderPreset(resolved, 'backend:fallback-only')).toMatchObject({
      mark: null,
      iconUrl: null,
      hint: t('providerPreset.backendHint')
    })
    expect(findProviderPreset(resolved, 'backend:openrouter')).toMatchObject({
      mark: 'openrouter',
      iconUrl: null,
      hint: t('providerPreset.openrouterHint')
    })
  })
})

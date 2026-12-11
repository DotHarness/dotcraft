import { afterEach, describe, expect, it, vi } from 'vitest'
import { createProvider, updateProvider, ProviderExistsError, providerCreateValue, providerUpdateValue, type ProviderFields } from '../components/settings/providerConfigWrites'
import type { ProviderInfoWire } from '../components/settings/providerInfo'

const stored: ProviderInfoWire = {
  id: 'work',
  displayName: 'Work',
  protocol: 'openai-responses',
  hasApiKey: true,
  endPoint: 'https://api.example.com/v1',
  networkTimeoutSeconds: 60,
  authMethod: 'apiKey'
}

const unchanged: ProviderFields = {
  displayName: 'Work',
  protocol: 'openai-responses',
  backendId: null,
  authMethod: 'apiKey',
  apiKey: null,
  endPoint: 'https://api.example.com/v1',
  networkTimeoutSeconds: 60,
  supportsImageGeneration: null
}

describe('provider update edits', () => {
  it('writes only edited fields, a new key and cleared fields', () => {
    expect(providerUpdateValue(stored, unchanged)).toEqual({})
    expect(providerUpdateValue(stored, { ...unchanged, apiKey: 'sk-new', networkTimeoutSeconds: null }))
      .toEqual({ ApiKey: 'sk-new', NetworkTimeoutSeconds: null })
  })

  it('clears the stored key when switching to subscription sign-in or a backend', () => {
    expect(providerUpdateValue(stored, { ...unchanged, authMethod: 'chatgptOAuth', apiKey: 'ignored' }))
      .toEqual({ AuthMethod: 'chatgptOAuth', ApiKey: null })
    expect(providerUpdateValue(stored, {
      ...unchanged, backendId: 'local-llm', protocol: 'local-chat', authMethod: 'device', apiKey: 'ignored'
    })).toEqual({
      BackendId: 'local-llm', Protocol: 'local-chat', AuthMethod: 'device', EndPoint: null, ApiKey: null
    })
  })

  it('leaves image support alone for a backend that reports it', () => {
    const backend = { ...stored, backendId: 'local-llm', protocol: 'local-chat', authMethod: 'device', endPoint: '',
      hasApiKey: false, supportsImageGeneration: true }
    expect(providerUpdateValue(backend, {
      ...unchanged, backendId: 'local-llm', protocol: 'local-chat', authMethod: 'device', endPoint: ''
    })).toEqual({})
  })
})

describe('provider create value', () => {
  it('writes backend and subscription sign-in without HTTP fields or a key', () => {
    expect(providerCreateValue({
      ...unchanged,
      displayName: '',
      backendId: 'local-llm',
      protocol: 'local-chat',
      authMethod: 'device',
      apiKey: 'ignored',
      endPoint: 'https://ignored.example.com',
      networkTimeoutSeconds: null
    })).toEqual({ BackendId: 'local-llm', Protocol: 'local-chat', AuthMethod: 'device' })
    expect(providerCreateValue({ ...unchanged, authMethod: 'chatgptOAuth', apiKey: 'ignored', networkTimeoutSeconds: null }))
      .toEqual({ Protocol: 'openai-responses', DisplayName: 'Work', AuthMethod: 'chatgptOAuth', EndPoint: 'https://api.example.com/v1' })
  })
})

describe('provider create', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  function stubConfigRead(userConfig: Record<string, unknown>) {
    const sendRequest = vi.fn(async (method: string) => method === 'config/read'
      ? { layers: [{ name: { type: 'user' }, version: 'v1', config: userConfig }] }
      : {})
    vi.stubGlobal('window', { api: { appServer: { sendRequest } } })
    return sendRequest
  }

  it('refuses an id that the fresh configuration already holds', async () => {
    const sendRequest = stubConfigRead({ Providers: { WORK: { Protocol: 'openai-responses' } } })
    await expect(createProvider('work', unchanged)).rejects.toBeInstanceOf(ProviderExistsError)
    expect(sendRequest).not.toHaveBeenCalledWith('config/batchWrite', expect.anything(), expect.anything())
  })

  it('writes against the version of the snapshot it checked', async () => {
    const sendRequest = stubConfigRead({ Providers: { other: { Protocol: 'openai-responses' } } })
    await createProvider('work', unchanged)
    expect(sendRequest).toHaveBeenCalledWith(
      'config/batchWrite',
      expect.objectContaining({ expectedVersion: 'v1' }),
      expect.anything()
    )
  })

  it('keeps OpenRouter keys, endpoints and routing preferences in explicit backend configuration', () => {
    expect(providerCreateValue({ ...unchanged, backendId: 'openrouter', protocol: 'auto', apiKey: 'router-key',
      endPoint: 'https://openrouter.ai/api/v1', backendSettings: { only: ['anthropic'] } })).toMatchObject({
      BackendId: 'openrouter', Protocol: 'auto', ApiKey: 'router-key', EndPoint: 'https://openrouter.ai/api/v1',
      BackendSettings: { only: ['anthropic'] }
    })
  })

  it('replaces the routing object so clearing a preference deletes it', async () => {
    const sendRequest = stubConfigRead({})
    const previous = { ...stored, backendId: 'openrouter', backendSettings: { only: ['anthropic'] } }
    await updateProvider(previous, { ...unchanged, backendId: 'openrouter', backendSettings: {} })
    expect(sendRequest).toHaveBeenCalledWith('config/batchWrite', expect.objectContaining({ edits: expect.arrayContaining([
      expect.objectContaining({ value: {}, mergeStrategy: 'replace' })
    ]) }), expect.anything())
  })
})

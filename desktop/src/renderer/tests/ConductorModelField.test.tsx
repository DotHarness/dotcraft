import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { LocaleProvider } from '../contexts/LocaleContext'
import { ConductorModelField } from '../components/settings/panels/subAgentModels/ConductorModelField'
import { useConductorModelStore } from '../stores/conductorModelStore'
import { useConfigStore } from '../stores/configStore'
import { useConnectionStore } from '../stores/connectionStore'
import { useModelCatalogStore } from '../stores/modelCatalogStore'
import type { WorkspaceResourceScope } from '../stores/workspaceResourceScope'

const settingsGet = vi.fn()
const settingsSet = vi.fn()
const sendRequest = vi.fn()
const sendConnectionRequest = vi.fn()
const scope: WorkspaceResourceScope = { projectKey: '/workspace', connectionKey: '/workspace', connectionId: 'connection-1' }

const providers = [
  { id: 'openai', displayName: 'OpenAI', backend: 'openai', configured: true, isConfigured: true, hasApiKey: true, authMode: 'apiKey' }
] as never[]

const mainPreference = {
  model: 'gpt-6.3-astra',
  reasoning: { enabled: true, effort: 'high' as const, output: 'full' as const },
  speed: 'standard' as const
}

const customSelection = {
  providerId: 'openai',
  preference: {
    model: 'gpt-6.3-astra',
    reasoning: { enabled: true, effort: 'medium' as const, output: 'full' as const },
    speed: 'standard' as const
  }
}

beforeEach(() => {
  settingsGet.mockReset().mockResolvedValue({ locale: 'en', conductorModel: customSelection })
  settingsSet.mockReset().mockResolvedValue(undefined)
  sendRequest.mockReset().mockImplementation(async (method: string) => {
    if (method === 'model/list') return { success: true, providerId: 'openai', models: [{ id: 'gpt-6.3-astra', displayName: 'gpt-6.3-astra' }] }
    return {}
  })
  sendConnectionRequest.mockReset().mockImplementation((_key, method, params, timeout) =>
    sendRequest(method, params, ...(timeout == null ? [] : [timeout])))
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      appServer: { sendRequest, sendConnectionRequest },
      settings: { get: settingsGet, set: settingsSet }
    }
  })
  useConductorModelStore.setState({ model: null })
  useConfigStore.getState().reset()
  useConfigStore.getState().activate(scope)
  useModelCatalogStore.getState().reset()
  useConnectionStore.setState({
    status: 'connected',
    connectionKey: scope.connectionKey,
    connectionId: scope.connectionId,
    capabilities: { workspaceConfigManagement: true, modelCatalogManagement: true }
  })
})

function renderField() {
  return render(
    <LocaleProvider>
      <ConductorModelField
        mainProviderId="openai"
        mainPreference={mainPreference}
        providers={providers}
      />
    </LocaleProvider>
  )
}

describe('ConductorModelField', () => {
  it('renders hydrated custom selection immediately across remounts without re-fetching settings', () => {
    useConductorModelStore.getState().hydrate({ conductorModel: customSelection })

    const { rerender } = render(
      <LocaleProvider>
        <ConductorModelField
          mainProviderId="openai"
          mainPreference={mainPreference}
          providers={providers}
        />
      </LocaleProvider>
    )
    expect(screen.getByRole('button', { name: 'Custom' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: 'Inherit' }).getAttribute('aria-pressed')).toBe('false')

    settingsGet.mockClear()
    rerender(<LocaleProvider>{null}</LocaleProvider>)
    rerender(
      <LocaleProvider>
        <ConductorModelField
          mainProviderId="openai"
          mainPreference={mainPreference}
          providers={providers}
        />
      </LocaleProvider>
    )

    expect(screen.getByRole('button', { name: 'Custom' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: 'Inherit' }).getAttribute('aria-pressed')).toBe('false')
    expect(settingsGet).not.toHaveBeenCalled()
  })

  it('persists changes through the store', async () => {
    renderField()
    expect(screen.getByRole('button', { name: 'Inherit' }).getAttribute('aria-pressed')).toBe('true')

    fireEvent.click(screen.getByRole('button', { name: 'Custom' }))
    await waitFor(() => {
      expect(settingsSet).toHaveBeenCalledWith({
        conductorModel: { providerId: 'openai', preference: mainPreference }
      })
    })
    expect(useConductorModelStore.getState().model).toEqual({ providerId: 'openai', preference: mainPreference })

    fireEvent.click(screen.getByRole('button', { name: 'Inherit' }))
    await waitFor(() => {
      expect(settingsSet).toHaveBeenCalledWith({ conductorModel: null })
    })
    expect(useConductorModelStore.getState().model).toBeNull()
  })
})

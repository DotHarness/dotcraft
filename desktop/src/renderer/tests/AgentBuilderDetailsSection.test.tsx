import { useState, type JSX } from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { LocaleProvider } from '../contexts/LocaleContext'
import { AgentBuilderDetailsSection } from '../components/agents/AgentBuilderDetailsSection'
import { createEmptyDraft, type ProfileDraft } from '../components/agents/agentProfileDraft'
import { useConfigStore } from '../stores/configStore'
import { useConnectionStore } from '../stores/connectionStore'
import { useModelCatalogStore } from '../stores/modelCatalogStore'
import { useProvidersStore } from '../stores/providersStore'
import type { WorkspaceResourceScope } from '../stores/workspaceResourceScope'

const sendRequest = vi.fn()
const sendConnectionRequest = vi.fn()
const scope: WorkspaceResourceScope = { projectKey: '/workspace', connectionKey: '/workspace', connectionId: 'connection-1' }

const providerPayload = {
  providers: [
    { id: 'openai', displayName: 'OpenAI', protocol: 'openai-responses', authMethod: 'apiKey', hasApiKey: true },
    { id: 'anthropic', displayName: 'Anthropic', protocol: 'anthropic-messages', authMethod: 'apiKey', hasApiKey: true }
  ]
}

function Harness({ initialDraft, preview = false }: { initialDraft?: ProfileDraft; preview?: boolean }): JSX.Element {
  const [draft, setDraft] = useState<ProfileDraft>(() => initialDraft ?? createEmptyDraft())
  return (
    <LocaleProvider>
      <AgentBuilderDetailsSection draft={draft} setDraft={setDraft} preview={preview} />
      <output data-testid="draft-model">{JSON.stringify(draft.providerPreference)}</output>
      <output data-testid="draft-approval">{draft.permissions.approvalPolicy}</output>
    </LocaleProvider>
  )
}

beforeEach(() => {
  sendRequest.mockReset().mockImplementation(async (method: string, params?: Record<string, unknown>) => {
    if (method === 'config/read') {
      return {
        config: {
          ProviderId: 'openai',
          ProviderPreferences: {
            openai: {
              model: 'gpt-5.6',
              reasoning: { enabled: true, effort: 'medium', output: 'full' },
              speed: 'standard'
            }
          }
        },
        origins: {}
      }
    }
    if (method === 'provider/list') return providerPayload
    if (method === 'model/list') {
      const providerId = typeof params?.providerId === 'string' ? params.providerId : 'openai'
      return {
        success: true,
        providerId,
        models: providerId === 'anthropic'
          ? [{ id: 'claude-sonnet-4-6', displayName: 'Claude Sonnet 4.6' }]
          : [{ id: 'gpt-5.6', displayName: 'GPT-5.6' }, { id: 'gpt-5.4-mini', displayName: 'GPT-5.4 Mini' }]
      }
    }
    return { status: 'ok' }
  })
  sendConnectionRequest.mockReset().mockImplementation((_key, method, params, timeout) =>
    sendRequest(method, params, ...(timeout == null ? [] : [timeout])))
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      appServer: { sendRequest, sendConnectionRequest },
      settings: { get: async () => ({ locale: 'en' }), set: async () => {} }
    }
  })
  useConfigStore.getState().reset()
  useConfigStore.getState().activate(scope)
  useProvidersStore.getState().reset()
  useProvidersStore.getState().activate(scope)
  useModelCatalogStore.getState().reset()
  useConnectionStore.setState({
    status: 'connected',
    connectionKey: scope.connectionKey,
    connectionId: scope.connectionId,
    capabilities: { workspaceConfigManagement: true, modelCatalogManagement: true, providerManagement: true }
  })
})

describe('AgentBuilderDetailsSection', () => {
  it('toggles Inherit/Custom model selection and updates approval policy', async () => {
    render(<Harness />)

    await waitFor(() => expect(useConfigStore.getState().status).toBe('ready'))
    await waitFor(() => expect(useProvidersStore.getState().status).toBe('ready'))

    fireEvent.click(screen.getByLabelText('Approval'))
    fireEvent.click(screen.getByText('Full access'))
    expect(screen.getByTestId('draft-approval').textContent).toBe('autoApprove')
    expect(screen.getByRole('button', { name: 'Inherit' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByLabelText('Provider').hasAttribute('disabled')).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: 'Custom' }))

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Custom' }).getAttribute('aria-pressed')).toBe('true')
      expect(screen.getByLabelText('Provider').hasAttribute('disabled')).toBe(false)
      expect(screen.getByTestId('draft-model').textContent).toContain('"providerId":"openai"')
      expect(screen.getByTestId('draft-model').textContent).toContain('"model":"gpt-5.6"')
    })

    fireEvent.click(screen.getByRole('button', { name: 'Inherit' }))
    await waitFor(() => {
      expect(screen.getByTestId('draft-model').textContent).toBe('null')
      expect(screen.getByLabelText('Provider').hasAttribute('disabled')).toBe(true)
    })
  })

  it('keeps model controls disabled in preview mode', async () => {
    render(<Harness preview />)

    await waitFor(() => expect(useConfigStore.getState().status).toBe('ready'))
    expect(screen.getByRole('button', { name: 'Custom' }).hasAttribute('disabled')).toBe(true)
    expect(screen.getByLabelText('Provider').hasAttribute('disabled')).toBe(true)
  })
})

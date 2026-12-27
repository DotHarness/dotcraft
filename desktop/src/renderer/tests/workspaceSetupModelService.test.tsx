import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { WorkspaceSetupWizard } from '../components/WorkspaceSetupWizard'
import { LocaleProvider } from '../contexts/LocaleContext'
import type { ModelServiceResult } from '../../shared/modelService'
import type { WorkspaceStatusPayload } from '../../shared/workspaceSetup'
import { installDesktopApiMock } from './desktopApiMock'

const connection = { id: 'team', displayName: '', endpoint: 'https://models.example' }
const provider = (id: string, displayName: string) => ({
  id, displayName, protocol: 'openai-responses', hasApiKey: false, endPoint: 'https://upstream.example/v1', authMethod: 'apiKey'
})
const accepted: ModelServiceResult = {
  kind: 'success',
  connection: { ...connection, state: 'connected' },
  providers: [provider('team:openai', 'OpenAI'), provider('team:other', 'Other')]
}

function renderSetup(status: Partial<WorkspaceStatusPayload>, modelService: object) {
  const listSetupModels = vi.fn().mockResolvedValue({ kind: 'success', models: [{ id: 'team-model' }] })
  const runSetup = vi.fn().mockResolvedValue(undefined)
  installDesktopApiMock({
    workspace: { listSetupModels },
    modelService,
    settings: { get: async () => ({ locale: 'en' }) }
  })
  render(
    <LocaleProvider>
      <WorkspaceSetupWizard
        workspaceStatus={{ status: 'needs-setup', workspacePath: '/project', hasUserConfig: false, providers: [], ...status }}
        onRunSetup={runSetup}
        onCancel={() => undefined}
      />
    </LocaleProvider>
  )
  return { listSetupModels, runSetup }
}

it('finishes setup with an address and a credential alone once the service accepts them', async () => {
  const connect = vi.fn()
    .mockResolvedValueOnce({ kind: 'error', errorCode: 'unauthorized', errorMessage: 'refused' })
    .mockResolvedValue(accepted)
  const { listSetupModels, runSetup } = renderSetup({}, { connect })
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
  fireEvent.click(screen.getByRole('radio', { name: /Model service/ }))
  fireEvent.change(screen.getByLabelText('Address'), { target: { value: connection.endpoint } })
  fireEvent.change(screen.getByLabelText('Credential'), { target: { value: 'caller-test' } })

  fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
  await screen.findByRole('alert')
  expect(listSetupModels).not.toHaveBeenCalled()

  fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
  await waitFor(() => expect(listSetupModels).toHaveBeenCalledWith({ providerId: 'team:openai' }))
  const finish = screen.getByRole('button', { name: /finish|start/i })
  await waitFor(() => expect(finish.hasAttribute('disabled')).toBe(false))
  fireEvent.click(finish)
  await waitFor(() => expect(runSetup).toHaveBeenCalledWith(
    expect.objectContaining({ providerMode: 'existing', providerId: 'team:openai', model: 'team-model' }),
    expect.anything()
  ))
})

it('lists an already connected service’s providers and selects the one the user defaults to', async () => {
  renderSetup(
    { hasUserConfig: true, modelService: connection, userConfigDefaults: { providerId: 'team:other', model: 'team-model' } },
    { get: vi.fn().mockResolvedValue(accepted) }
  )
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
  const selected = await screen.findByRole('radio', { name: /Other/ })
  await waitFor(() => expect(selected.getAttribute('aria-checked')).toBe('true'))
})

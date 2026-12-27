import { expect, it, vi } from 'vitest'
import { createDesktopPluginModelService } from '../plugins/desktopPluginModelService'
import { installDesktopApiMock } from './desktopApiMock'

const request = { id: 'team', endpoint: 'https://models.example', token: 'caller-test' }

it('manages this computer’s connection without the foreground project and reports a stable error code', async () => {
  const connection = { id: 'team', displayName: 'Team', endpoint: request.endpoint, state: 'connected' as const }
  const connect = vi.fn()
    .mockResolvedValueOnce({ kind: 'success', connection, providers: [] })
    .mockResolvedValueOnce({ kind: 'error', errorCode: 'unauthorized', errorMessage: 'refused' })
  installDesktopApiMock({ modelService: { connect } })
  const scope = { active: true, cleanups: new Set<() => void>() }
  const host = createDesktopPluginModelService(scope)

  await expect(host.connect(request)).resolves.toEqual(connection)
  await expect(host.connect(request)).rejects.toMatchObject({ code: 'unauthorized' })
  scope.active = false
  await expect(host.connect(request)).rejects.toThrow('not active')
  expect(connect).toHaveBeenCalledTimes(2)
})

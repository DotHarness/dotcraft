import '../../../renderer/tests/setupPluginRuntime'
import { describe, expect, it, vi } from 'vitest'

import { requestConductorGuide } from './conductor'
import { activate } from './index'
import { validateActivation } from '../../../renderer/plugins/desktopPluginValidation'
import { installDesktopApiMock } from '../../../renderer/tests/desktopApiMock'
import { installConductorTestHost } from './conductorPluginTestHost'

describe('Conductor plugin activation', () => {
  it('requests the conductor guide only after three local projects were opened in the past week', async () => {
    installDesktopApiMock({})
    const host = installConductorTestHost()
    const request = vi.spyOn(host.ui, 'requestSpaceGuide')
    const project = (path: string, daysAgo: number) => ({
      path, name: path, active: false, lastOpenedAt: new Date(Date.now() - daysAgo * 86_400_000).toISOString()
    })
    const projects = [project('one', 1), project('two', 6), project('three', 8)]
    vi.spyOn(host.workspaces, 'listLocalProjects').mockResolvedValue(projects)
    await requestConductorGuide(host)
    expect(request).not.toHaveBeenCalled()

    projects[2] = project('three', 0)
    await requestConductorGuide(host)
    expect(request).toHaveBeenCalledWith('conductor')

    vi.spyOn(host.threads, 'findOwned').mockReturnValue({ threadId: 'existing-conductor', workspacePath: 'one' })
    await requestConductorGuide(host)
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('contributes the conductor space without touching the Oratorio service', async () => {
    const getContext = vi.fn()
    installDesktopApiMock({
      settings: { get: vi.fn().mockResolvedValue({ locale: 'en' }) },
      oratorio: { getContext, onEvent: vi.fn(() => vi.fn()) }
    })
    const host = installConductorTestHost()

    const activation = await activate(host)

    expect(activation?.spaces?.map((space) => space.id)).toEqual(['conductor'])
    expect(activation?.mainViews ?? []).toEqual([])
    expect(getContext).not.toHaveBeenCalled()
    expect(() => validateActivation('conductor', '1.0.0', 'r1', host, activation)).not.toThrow()
    activation?.dispose?.()
  })
})

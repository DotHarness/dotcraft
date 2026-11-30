import type { DesktopPluginActivate } from '@dotcraft/plugin'

import { ConductorMascot, ConductorPermissions, conductorSpace, findConductor, requestConductorGuide } from './conductor'
import { conductorLocalizedText } from './conductor-i18n'
import { buildConductorMenuEntries, createConductorComposerGate } from './conductor-lifecycle'
import { createConductorProactiveController } from './conductor-proactive'
import { ConductorIntro } from './ConductorIntro'
import { installConductorHost } from './runtime'

export const activate: DesktopPluginActivate = (host) => {
  const uninstallHost = installConductorHost(host)
  const proactive = createConductorProactiveController(host)
  const lifecycleHooks = { proactive }

  host.effect(() => proactive.start())
  host.ui.wrap('composer', createConductorComposerGate(lifecycleHooks))
  host.ui.wrap('composer.mascot', ConductorMascot)
  host.ui.wrap('composer.toolbar.permissions', ConductorPermissions)
  host.ui.add('conversation.empty', ConductorIntro)
  host.ui.addThreadMenuItems((context) =>
    context.threadId === findConductor(host)?.threadId ? buildConductorMenuEntries(host, lifecycleHooks) : []
  )
  const onSessionChange = (): void => {
    void requestConductorGuide(host).catch(() => {})
  }
  host.session.onChange(onSessionChange)
  onSessionChange()

  return {
    spaces: [conductorSpace(conductorLocalizedText('conductor'), lifecycleHooks)],
    dispose() {
      uninstallHost()
    }
  }
}

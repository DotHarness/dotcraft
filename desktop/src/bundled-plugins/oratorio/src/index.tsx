import type { DesktopPluginActivate } from '@dotcraft/plugin'

import { OratorioSettingsSurface } from './OratorioSettingsSurface'
import { OratorioView } from './OratorioView'
import { BoardIcon } from './BoardIcon'
import { parseOratorioNavigationUrl, requestOratorioNavigation } from './oratorio-navigation'
import { installOratorioHost } from './runtime'

const boardLabel = {
  default: 'Board',
  translations: {
    'zh-Hans': '看板',
    ja: 'ボード',
    ko: '보드',
    es: 'Tablero',
    fr: 'Tableau',
    de: 'Board'
  }
}

const settingsLabel = { default: 'Oratorio' }

export const activate: DesktopPluginActivate = (host) => {
  const uninstallHost = installOratorioHost(host)

  host.navigation.onOpenUrl((url) => {
    const target = parseOratorioNavigationUrl(url)
    if (!target) return false
    requestOratorioNavigation(target)
    if (target.kind === 'settings') host.navigation.openSettingsPage('oratorio')
    else host.navigation.openMainView('board')
    return true
  })
  // Resolving the context is what asks Hub to start the Oratorio server; a missing executable
  // is normal in a Desktop-only checkout.
  void host.oratorio.getContext().catch(() => {})

  return {
    mainViews: [{ id: 'board', label: boardLabel, icon: BoardIcon, order: 55, component: OratorioView }],
    settingsPages: [{ id: 'oratorio', label: settingsLabel, icon: BoardIcon, order: 45, component: OratorioSettingsSurface }],
    dispose() {
      uninstallHost()
    }
  }
}

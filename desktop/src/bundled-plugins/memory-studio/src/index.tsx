import type { DesktopPluginActivate } from '@dotcraft/plugin'
import { localizedLabel, translate } from './i18n'
import { MemoryIcon } from './MemoryIcon'
import { MemoryView } from './MemoryView'
import { MemoryEntryOverlay } from './entries/MemoryEntryDialog'
import { MemoryPolicySettings } from './policy/MemoryPolicySettings'
import { installMemoryStudioHost } from './runtime'
import { isMemoryEnabled, trackMemoryEnabled } from './state/memoryEnabled'
import { MEMORY_VIEW_ID, MemorySources } from './summary/MemorySources'

export const activate: DesktopPluginActivate = (host) => {
  host.effect(() => installMemoryStudioHost(host))
  host.effect(() => trackMemoryEnabled(host))
  host.ui.add('summary.sources', MemorySources)
  host.ui.add('app.overlay', MemoryEntryOverlay)
  host.ui.wrap('settings.personalization', MemoryPolicySettings)
  return {
    mainViews: [{ id: MEMORY_VIEW_ID, label: localizedLabel('view.title'), icon: MemoryIcon, order: 60, component: MemoryView }],
    messageActions: [{
      id: 'remember',
      label: localizedLabel('action.remember'),
      icon: MemoryIcon,
      order: 60,
      isAvailable: (message) => isMemoryEnabled() && message.text.trim().length > 0,
      execute: (message) => {
        host.navigation.quoteMessage(message, translate(host.environment.locale, 'action.rememberPrompt'))
      }
    }]
  }
}

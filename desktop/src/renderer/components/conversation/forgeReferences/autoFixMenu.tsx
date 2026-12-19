import { Wrench } from 'lucide-react'
import type { ForgeProvider } from '../../../../shared/forgeReferences'
import type { AutoFixView } from '../../../../shared/pullRequestAutoFix'
import type { ContextMenuEntry } from '../../ui/ContextMenu'

type Translate = (key: string, vars?: Record<string, string | number>) => string

const CLI_NAMES = { github: 'GitHub CLI', gitlab: 'GitLab CLI' } satisfies Record<ForgeProvider, string>

export function autoFixHint(view: AutoFixView, provider: ForgeProvider, t: Translate): string {
  switch (view.kind) {
    case 'unavailable':
      return t(`autoFix.unavailable.${view.reason}`)
    case 'elsewhere':
      return t('autoFix.elsewhere', { chat: view.chatTitle })
    case 'off':
      return t('autoFix.description')
    case 'on':
      return 'reason' in view.progress
        ? t(`autoFix.reason.${view.progress.reason}`, { cli: CLI_NAMES[provider] })
        : t(`autoFix.state.${view.progress.state}`)
  }
}

export function autoFixMenuItems(view: AutoFixView | null, toggle: () => void, provider: ForgeProvider, t: Translate): ContextMenuEntry[] {
  if (!view) return []
  const on = view.kind === 'on'
  return [
    { type: 'separator' },
    {
      label: t('autoFix.label'),
      icon: <Wrench size={16} />,
      selection: 'checkbox',
      checked: on,
      disabled: view.kind === 'unavailable',
      title: autoFixHint(view, provider, t),
      onClick: toggle
    }
  ]
}

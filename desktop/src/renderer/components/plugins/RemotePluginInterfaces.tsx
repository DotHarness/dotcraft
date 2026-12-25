import type { JSX } from 'react'
import { CircleAlert, Info } from 'lucide-react'
import { useT } from '../../contexts/LocaleContext'
import {
  authorizeDesktopPlugins,
  retryDesktopPlugins,
  revokeDesktopPlugins,
  useDesktopPluginSource
} from '../../plugins/desktopPluginSource'
import { hasActiveInterface, usePluginStore, type PluginEntry } from '../../stores/pluginStore'
import { styles as catalogStyles } from '../catalog/CatalogSurface'
import { ActionTooltip } from '../ui/ActionTooltip'
import { Button } from '../ui/Button'
import { PillSwitch } from '../ui/PillSwitch'
import styles from './RemotePluginInterfaces.module.css'

type RemoteInterfaceIssue = 'outdated' | 'failed' | 'notShown'

export function useRemoteInterfaceIssue(): (plugin: PluginEntry) => RemoteInterfaceIssue | null {
  const { source, errors } = useDesktopPluginSource()
  return (plugin) => {
    if (!source?.remote || !hasActiveInterface(plugin)) return null
    if (!source.supported) return 'outdated'
    if (errors[plugin.id] || errors.source) return 'failed'
    return source.trusted ? null : 'notShown'
  }
}

export function RemotePluginInterfacesRow({ serverName }: { serverName: string | null }): JSX.Element | null {
  const t = useT()
  const { source, busy } = useDesktopPluginSource()
  const hasInterface = usePluginStore((state) => state.plugins.some(hasActiveInterface))
  if (!source?.remote || !hasInterface) return null

  const label = t('desktopPlugins.remote.show')
  return (
    <div className={styles.row}>
      <span className={styles.text}>
        <strong style={catalogStyles.rowTitle}>{label}</strong>
        <span style={{ ...catalogStyles.rowDesc, whiteSpace: 'normal' }}>{t('desktopPlugins.remote.showHint')}</span>
      </span>
      <span className={styles.control}>
        <ActionTooltip
          label=""
          disabledReason={source.supported
            ? undefined
            : t('desktopPlugins.remote.updateFirst', { server: serverName ?? t('desktopPlugins.remote.server') })}
        >
          <PillSwitch
            checked={source.supported && source.trusted}
            disabled={busy || !source.supported}
            aria-busy={busy}
            aria-label={label}
            size="sm"
            onChange={(checked) => void (checked ? authorizeDesktopPlugins() : revokeDesktopPlugins())}
          />
        </ActionTooltip>
      </span>
    </div>
  )
}

export function RemotePluginInterfaceNotice({
  plugin,
  serverName
}: {
  plugin: PluginEntry
  serverName: string | null
}): JSX.Element | null {
  const t = useT()
  const busy = useDesktopPluginSource((state) => state.busy)
  const issue = useRemoteInterfaceIssue()(plugin)
  if (!issue) return null

  const failed = issue === 'failed'
  const Icon = failed ? CircleAlert : Info
  return (
    <div role={failed ? 'alert' : 'status'} className={styles.notice}>
      <span className={styles.message}>
        <Icon size={14} aria-hidden className={styles.icon} data-tone={failed ? 'error' : undefined} />
        <span>
          {issue === 'outdated'
            ? t('desktopPlugins.remote.outdated', { server: serverName ?? t('desktopPlugins.remote.server') })
            : t(failed ? 'desktopPlugins.remote.failed' : 'desktopPlugins.remote.notShown')}
        </span>
      </span>
      {issue !== 'outdated' && (
        <Button
          size="sm"
          disabled={busy}
          onClick={failed ? retryDesktopPlugins : () => void authorizeDesktopPlugins()}
        >
          {t(failed ? 'common.retry' : 'desktopPlugins.remote.allow')}
        </Button>
      )}
    </div>
  )
}

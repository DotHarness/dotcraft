import type { JSX } from 'react'
import { RefreshCw, Settings } from 'lucide-react'
import { useLocale, useT } from '../../../../contexts/LocaleContext'
import type { McpServerConfigWire, McpServerStatusWire, McpStartupStat } from '../../../../stores/mcpStore'
import { ActionTooltip } from '../../../ui/ActionTooltip'
import { Button } from '../../../ui/Button'
import { IconButton } from '../../../ui/IconButton'
import { PillSwitch } from '../../../ui/PillSwitch'
import { SettingsEmptyRow, SettingsGroup, SettingsRow } from '../../SettingsGroup'
import { settingsHintStyle, settingsLabelStyle } from '../../settingsTypography'
import { buildMcpServerStats } from './mcpServerStats'
import styles from './McpServerList.module.css'

export function isPluginManagedMcpServer(server: McpServerConfigWire, originsEnabled: boolean): boolean {
  return (originsEnabled && server.origin?.kind === 'plugin') || server.readOnly === true
}

interface McpServerListProps {
  servers: McpServerConfigWire[]
  statuses: Record<string, McpServerStatusWire>
  startupStats: Record<string, McpStartupStat>
  loading: boolean
  error: string | null
  reloading: boolean
  originsEnabled: boolean
  togglingServerName: string | null
  authenticatingServerName: string | null
  onEdit: (server: McpServerConfigWire) => void
  onToggle: (server: McpServerConfigWire, enabled: boolean) => void
  onAuthenticate: (server: McpServerConfigWire) => void
  onViewPlugin: (server: McpServerConfigWire) => void
  onReload: () => void
}

type RowHandlers = Pick<McpServerListProps, 'onEdit' | 'onToggle' | 'onAuthenticate' | 'onViewPlugin'>

export function McpServerList({
  servers,
  statuses,
  startupStats,
  loading,
  error,
  reloading,
  originsEnabled,
  togglingServerName,
  authenticatingServerName,
  onReload,
  ...handlers
}: McpServerListProps): JSX.Element {
  const t = useT()
  const own = servers.filter((server) => !isPluginManagedMcpServer(server, originsEnabled))
  const fromPlugins = servers.filter((server) => {
    if (!isPluginManagedMcpServer(server, originsEnabled)) return false
    const status = statuses[server.name.trim().toLowerCase()]
    return status && status.origin?.pluginId === server.origin?.pluginId
  })
  const row = (server: McpServerConfigWire, pluginManaged: boolean) => {
    const key = server.name.trim().toLowerCase()
    return (
      <McpServerRow
        key={server.name}
        server={server}
        status={statuses[key]}
        startupStat={startupStats[key]}
        pluginManaged={pluginManaged}
        toggling={togglingServerName === server.name}
        authenticating={authenticatingServerName === server.name}
        {...handlers}
      />
    )
  }

  return (
    <>
      <SettingsGroup
        title={t('settings.group.servers')}
        headerAction={
          !loading && !error && own.length > 0 ? (
            <IconButton
              icon={<RefreshCw size={14} aria-hidden="true" />}
              label={t('settings.mcp.reloadServers')}
              loading={reloading}
              onClick={onReload}
            />
          ) : undefined
        }
      >
        {loading ? (
          <SettingsEmptyRow>{t('settings.mcp.loading')}</SettingsEmptyRow>
        ) : error ? (
          <SettingsEmptyRow tone="error">{error}</SettingsEmptyRow>
        ) : own.length === 0 ? (
          <SettingsEmptyRow>{t('settings.mcp.empty.title')}</SettingsEmptyRow>
        ) : (
          own.map((server) => row(server, false))
        )}
      </SettingsGroup>
      {!loading && !error && fromPlugins.length > 0 && (
        <SettingsGroup title={t('settings.mcp.fromPlugins')}>
          {fromPlugins.map((server) => row(server, true))}
        </SettingsGroup>
      )}
    </>
  )
}

function McpServerRow({
  server,
  status,
  startupStat,
  pluginManaged,
  toggling,
  authenticating,
  onEdit,
  onToggle,
  onAuthenticate,
  onViewPlugin
}: {
  server: McpServerConfigWire
  status: McpServerStatusWire | undefined
  startupStat: McpStartupStat | undefined
  pluginManaged: boolean
  toggling: boolean
  authenticating: boolean
} & RowHandlers): JSX.Element {
  const t = useT()
  const locale = useLocale()
  const needsSignIn = server.enabled && status?.authStatus === 'notLoggedIn'
  const stats = buildMcpServerStats(server, status, startupStat, pluginManaged, locale, t)

  return (
    <SettingsRow>
      <div className={styles.row} data-busy={toggling || undefined}>
        <div className={styles.text}>
          <strong className={styles.name} style={settingsLabelStyle()}>
            {server.name}
          </strong>
          {stats && (
            <div className={styles.statsWrap}>
              <ActionTooltip label={stats.tooltip} multiline placement="top">
                <span className={styles.stats} style={settingsHintStyle()}>
                  {stats.text}
                </span>
              </ActionTooltip>
            </div>
          )}
        </div>
        <div className={styles.actions}>
          {needsSignIn && (
            <Button loading={authenticating} onClick={() => onAuthenticate(server)}>
              {authenticating
                ? t('settings.mcp.authenticating')
                : status?.failureReason === 'reauthenticationRequired'
                  ? t('settings.mcp.reauthenticate')
                  : t('settings.mcp.authenticate')}
            </Button>
          )}
          {pluginManaged ? (
            server.origin?.pluginId && (
              <Button onClick={() => onViewPlugin(server)}>{t('settings.mcp.viewPlugin')}</Button>
            )
          ) : (
            <>
              <IconButton
                icon={<Settings size={15} aria-hidden="true" />}
                label={`Edit MCP server ${server.name}`}
                tooltipLabel={t('settings.mcp.serverSettings')}
                onClick={() => onEdit(server)}
              />
              <PillSwitch
                checked={server.enabled}
                disabled={toggling}
                onChange={(checked) => onToggle(server, checked)}
                aria-label={`Toggle MCP server ${server.name}`}
              />
            </>
          )}
        </div>
      </div>
    </SettingsRow>
  )
}

import { useId, useState } from 'react'
import { useT } from '../../contexts/LocaleContext'
import { useUIStore } from '../../stores/uiStore'
import { prefetchSettings } from '../../core/coreMainViewRoutes'
import { MemoryJournalFeatureGuide } from '../featureGuides/MemoryJournalFeatureGuide'
import {
  SIDEBAR_NAV_BORDER_INACTIVE,
  SIDEBAR_NAV_ICON_SLOT,
  SIDEBAR_NAV_LABEL,
  SIDEBAR_NAV_ROW_OUTER
} from './sidebarNavRowStyles'
import { SidebarNavIcon } from './SidebarNavIcon'
import { ShortcutBadge } from '../ui/ShortcutBadge'
import { ACTION_SHORTCUTS } from '../ui/shortcutKeys'

export function SidebarFooter({ showFeatureGuides = false }: { showFeatureGuides?: boolean }): JSX.Element {
  const t = useT()
  const anchorName = `--dc-settings-${useId()}`
  const settingsActive = useUIStore((state) => state.settingsOpen)
  const openSettings = useUIStore((state) => state.openSettings)
  const [settingsRowActive, setSettingsRowActive] = useState(false)
  return (
    <div
      style={{
        marginTop: '8px',
        padding: '8px 0',
        flexShrink: 0
      }}
    >
      <button
        className="dotcraft-sidebar-row-radius"
        type="button"
        data-nav-icon-host=""
        onClick={() => openSettings()}
        aria-label={t('sidebar.openSettingsAria')}
        onFocus={() => {
          setSettingsRowActive(true)
          prefetchSettings()
        }}
        onBlur={() => setSettingsRowActive(false)}
        onPointerEnter={prefetchSettings}
        onMouseEnter={() => setSettingsRowActive(true)}
        onMouseLeave={() => setSettingsRowActive(false)}
        style={{
          ...SIDEBAR_NAV_ROW_OUTER,
          ...SIDEBAR_NAV_BORDER_INACTIVE,
          anchorName,
          background: settingsActive
            ? 'var(--sidebar-control-active)'
            : settingsRowActive
              ? 'var(--sidebar-control-hover)'
              : 'transparent',
          color: 'var(--text-primary)',
          justifyContent: 'space-between',
          transition: 'background-color 120ms ease, color 120ms ease'
        }}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
          <span style={SIDEBAR_NAV_ICON_SLOT}>
            <SidebarNavIcon name="settings" />
          </span>
          <span style={{ ...SIDEBAR_NAV_LABEL, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {t('sidebarFooter.settings')}
          </span>
        </span>
        {settingsRowActive && <ShortcutBadge shortcut={ACTION_SHORTCUTS.settings} />}
      </button>
      {showFeatureGuides && <MemoryJournalFeatureGuide anchorName={anchorName} />}
    </div>
  )
}

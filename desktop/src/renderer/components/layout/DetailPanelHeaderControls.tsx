import { Maximize2, Minimize2 } from 'lucide-react'
import { useOptionalT } from '../../contexts/LocaleContext'
import { SidebarIcon } from '../ui/AppIcons'
import { IconButton } from '../ui/IconButton'
import { ACTION_SHORTCUTS } from '../ui/shortcutKeys'
import styles from './DetailPanelHeaderControls.module.css'

interface DetailPanelHeaderControlsProps {
  panelVisible: boolean
  detailPanelFullView: boolean
  detailPanelCompact: boolean
  onToggleDetailPanel: () => void
  onToggleDetailPanelFullView: () => void
}

export function DetailPanelHeaderControls({
  panelVisible,
  detailPanelFullView,
  detailPanelCompact,
  onToggleDetailPanel,
  onToggleDetailPanelFullView
}: DetailPanelHeaderControlsProps): JSX.Element {
  const t = useOptionalT()
  const fullViewLabel = t(detailPanelFullView ? 'detailPanel.exitFullView' : 'detailPanel.enterFullView')
  const toggleLabel = t(panelVisible ? 'detailPanel.closeAria' : 'threadHeader.panelToggleShowLabel')

  return (
    <div className={styles.slot} data-testid="detail-panel-header-controls">
      <div className={styles.controls}>
        {panelVisible && !detailPanelCompact && (
          <IconButton
            size={28}
            active={detailPanelFullView}
            activeTone="neutral"
            label={fullViewLabel}
            tooltipLabel={fullViewLabel}
            shortcut={ACTION_SHORTCUTS.toggleDetailFullView}
            tooltipPlacement="bottom"
            onClick={onToggleDetailPanelFullView}
            icon={detailPanelFullView
              ? <Minimize2 size={16} aria-hidden />
              : <Maximize2 size={16} aria-hidden />}
          />
        )}

        <IconButton
          size={28}
          aria-pressed={panelVisible}
          label={toggleLabel}
          tooltipLabel={toggleLabel}
          shortcut={ACTION_SHORTCUTS.toggleDetailPanel}
          tooltipPlacement="bottom"
          onClick={onToggleDetailPanel}
          icon={<SidebarIcon side="right" collapsed={!panelVisible} />}
        />
      </div>
    </div>
  )
}

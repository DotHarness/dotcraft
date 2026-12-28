import { useContext, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

import { SettingsHeaderSlotContext } from './settingsHeaderSlot'
import { settingsDescriptionStyle, settingsPageTitleStyle } from './settingsTypography'

interface SettingsPageHeaderProps {
  title: ReactNode
  description?: ReactNode
  action?: ReactNode
  /** Optional breadcrumb that replaces the title row on sub-pages (used for back-nav). */
  breadcrumb?: ReactNode
  tabs?: ReactNode
}

export function SettingsPageHeader({
  title,
  description,
  action,
  breadcrumb,
  tabs
}: SettingsPageHeaderProps): ReactNode {
  const slot = useContext(SettingsHeaderSlotContext)
  const header = (
    <div>
      <div style={settingsPageHeaderStyle()}>
        <div style={settingsPageHeaderTextStyle()}>
          {/* On sub-pages the breadcrumb's current segment is the heading, so it
              replaces the title row instead of stacking above a duplicate. */}
          {breadcrumb ?? <div style={settingsPageTitleStyle()}>{title}</div>}
          {description && <div style={settingsDescriptionStyle()}>{description}</div>}
        </div>
        {action && <div style={settingsPageHeaderActionStyle()}>{action}</div>}
      </div>
      {tabs && <div style={{ marginTop: '20px' }}>{tabs}</div>}
    </div>
  )
  return slot ? createPortal(header, slot) : header
}

export function settingsPageHeaderStyle(): CSSProperties {
  return {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: '12px'
  }
}

export function settingsPageHeaderTextStyle(): CSSProperties {
  return {
    minWidth: 0
  }
}

export function settingsPageHeaderActionStyle(): CSSProperties {
  return {
    flexShrink: 0
  }
}

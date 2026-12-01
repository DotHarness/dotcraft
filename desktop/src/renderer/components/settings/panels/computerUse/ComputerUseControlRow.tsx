import type { JSX, ReactNode } from 'react'

import { ActionTooltip } from '../../../ui/ActionTooltip'
import { PillSwitch } from '../../../ui/PillSwitch'
import { SettingsRow } from '../../SettingsGroup'
import { settingsHintStyle, settingsLabelStyle } from '../../settingsTypography'
import styles from './ComputerUsePanel.module.css'

export interface ControlRowToggle {
  checked: boolean
  busy?: boolean
  label: string
  tooltip?: string
  onToggle: (next: boolean) => void
}

interface ComputerUseControlRowProps {
  icon: ReactNode
  name: string
  detail: ReactNode
  action?: ReactNode
  onOpen?: () => void
  toggle?: ControlRowToggle
}

export function ComputerUseControlRow({ icon, name, detail, action, onOpen, toggle }: ComputerUseControlRowProps): JSX.Element {
  const identity = (
    <>
      {icon}
      <div className={styles.controlText}>
        <strong style={settingsLabelStyle()}>{name}</strong>
        <span className={styles.controlDetail} style={settingsHintStyle()}>{detail}</span>
      </div>
    </>
  )
  const control = toggle && (
    <PillSwitch
      checked={toggle.checked}
      disabled={toggle.busy}
      aria-busy={toggle.busy}
      aria-label={toggle.label}
      onChange={toggle.onToggle}
    />
  )
  return (
    <SettingsRow>
      <div className={styles.controlRow}>
        {onOpen
          ? <button type="button" className={styles.controlOpen} onClick={onOpen}>{identity}</button>
          : identity}
        <div className={styles.controlActions}>
          {action}
          {control && toggle?.tooltip ? <ActionTooltip label={toggle.tooltip}>{control}</ActionTooltip> : control}
        </div>
      </div>
    </SettingsRow>
  )
}

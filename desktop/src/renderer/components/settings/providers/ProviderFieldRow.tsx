import type { JSX, ReactNode } from 'react'
import { SettingsRow } from '../SettingsGroup'
import styles from './ProviderEditor.module.css'

export function ProviderFieldRow({ id, label, hint, error, children }: {
  id: string
  label: string
  hint?: string
  error?: string
  children: ReactNode
}): JSX.Element {
  return (
    <SettingsRow
      label={label}
      description={error ? <span className={styles.fieldError}>{error}</span> : hint}
      htmlFor={id}
      control={<div className={styles.field}>{children}</div>}
    />
  )
}

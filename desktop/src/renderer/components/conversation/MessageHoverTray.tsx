import type { ReactNode } from 'react'
import styles from './MessageHoverTray.module.css'

/** Message actions: above a message's top end, or beside its start edge level with its first line. */
export function MessageHoverTray({ visible, beside = false, children }: {
  visible: boolean
  beside?: boolean
  children: ReactNode
}): JSX.Element {
  return (
    <div className={styles.tray} data-visible={visible || undefined} data-beside={beside || undefined} data-above={beside ? undefined : ''}>
      <div className={styles.surface}>{children}</div>
    </div>
  )
}

import type { ReactNode } from 'react'
import styles from './MessageHoverTray.module.css'

/** Message actions level with a message's first line: in the gutter at its end, or beside its start edge. */
export function MessageHoverTray({ visible, beside = false, children }: {
  visible: boolean
  beside?: boolean
  children: ReactNode
}): JSX.Element {
  return (
    <div className={styles.tray} data-visible={visible || undefined} data-beside={beside || undefined}>
      <div className={styles.surface}>{children}</div>
    </div>
  )
}

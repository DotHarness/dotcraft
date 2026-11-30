import type { ReactNode } from 'react'
import styles from './MessageHoverTray.module.css'

/** Message actions that float beside a bubble's first line while the message is hovered or focused. */
export function MessageHoverTray({ side, visible, children }: { side: 'start' | 'end'; visible: boolean; children: ReactNode }): JSX.Element {
  return (
    <div className={styles.tray} data-side={side} data-visible={visible || undefined}>
      <div className={styles.surface}>{children}</div>
    </div>
  )
}

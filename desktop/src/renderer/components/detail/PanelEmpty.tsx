import type { JSX, ReactNode } from 'react'
import styles from './PanelEmpty.module.css'

export function PanelEmpty({ icon, title, hint }: { icon: ReactNode; title: string; hint?: string }): JSX.Element {
  return (
    <div className={styles.empty}>
      {icon}
      <p className={styles.title}>{title}</p>
      {hint ? <p>{hint}</p> : null}
    </div>
  )
}

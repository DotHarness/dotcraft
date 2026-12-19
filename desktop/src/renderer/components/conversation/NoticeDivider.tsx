import type { ReactNode } from 'react'
import { RunningShimmer } from '../ui/RunningShimmer'
import styles from './NoticeDivider.module.css'

interface NoticeDividerProps {
  ariaLabel: string
  icon: ReactNode
  title: string
  active?: boolean
}

export function NoticeDivider({ ariaLabel, icon, title, active = false }: NoticeDividerProps): JSX.Element {
  return (
    <div
      className={styles.notice}
      role={active ? 'status' : 'separator'}
      aria-live={active ? 'polite' : undefined}
      aria-label={ariaLabel}
    >
      <span className={styles.icon} aria-hidden>{icon}</span>
      <RunningShimmer as="div" className={styles.label} active={active}>
        {title}
      </RunningShimmer>
    </div>
  )
}

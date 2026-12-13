import { useT } from '../../contexts/LocaleContext'
import { ConductorIcon } from './ConductorIcon'
import styles from './ConductorTransitionShell.module.css'

export function ConductorTransitionShell(): JSX.Element {
  const t = useT()
  return (
    <div
      className={styles.root}
      role="status"
      aria-label={t('conversation.loadingThread')}
      data-testid="conductor-transition-shell"
    >
      <div className={styles.content}>
        <span className={styles.emblem} aria-hidden="true">
          <ConductorIcon size={24} strokeWidth={1.9} />
        </span>
        <span className={styles.label}>{t('conductor.name')}</span>
      </div>
    </div>
  )
}

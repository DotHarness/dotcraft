import type { JSX } from 'react'
import { AlertCircle, FolderGit2, RotateCcw } from 'lucide-react'
import { useT } from '../../contexts/LocaleContext'
import { Button } from '../ui/Button'
import type { WorktreeRecoveryKind } from './useWorktreeRecovery'
import styles from './WorktreeRecoveryRail.module.css'

export interface WorktreeRecoveryRailProps {
  kind: Exclude<WorktreeRecoveryKind, 'available'>
  busy?: boolean
  onRestore: () => void
  onDetach: () => void
  onRetry: () => void
}

export function WorktreeRecoveryRail({
  kind,
  busy = false,
  onRestore,
  onDetach,
  onRetry
}: WorktreeRecoveryRailProps): JSX.Element {
  const t = useT()
  const isError = kind === 'unavailable'
  const title = kind === 'unavailable'
    ? t('worktreeRecovery.unavailableTitle')
    : kind === 'gone'
      ? t('worktreeRecovery.missingTitle')
      : t('worktreeRecovery.cleanedUpTitle')
  const body = kind === 'unavailable'
    ? t('worktreeRecovery.unavailableBody')
    : kind === 'gone'
      ? t('worktreeRecovery.missingBody')
      : t('worktreeRecovery.cleanedUpBody')

  return (
    <div
      data-testid="worktree-recovery-rail"
      data-tone={isError ? 'error' : 'normal'}
      className={styles.rail}
      role="status"
    >
      <div className={styles.row}>
        <div className={styles.copy}>
          <span className={styles.icon} aria-hidden>
            {isError ? <AlertCircle size={15} strokeWidth={1.9} /> : <FolderGit2 size={15} strokeWidth={1.9} />}
          </span>
          <div className={styles.text}>
            <span className={styles.title}>{title}</span>
            <span className={styles.body}>{body}</span>
          </div>
        </div>
        <div className={styles.actions}>
          {kind === 'unavailable' ? (
            <Button size="sm" variant="secondary" loading={busy} onClick={onRetry}>
              {t('worktreeRecovery.retryCta')}
            </Button>
          ) : kind === 'gone' ? (
            <Button size="sm" variant="primary" loading={busy} onClick={onDetach}>
              {t('worktreeRecovery.detachCta')}
            </Button>
          ) : (
            <>
              <Button size="sm" variant="ghost" disabled={busy} onClick={onDetach}>
                {t('worktreeRecovery.detachCta')}
              </Button>
              <Button
                size="sm"
                variant="primary"
                iconLeft={<RotateCcw size={13} />}
                loading={busy}
                onClick={onRestore}
              >
                {t('worktreeRecovery.restoreCta')}
              </Button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

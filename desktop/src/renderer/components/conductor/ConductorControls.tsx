import type { JSX, ReactNode } from 'react'
import { Archive, Pause, Play } from 'lucide-react'
import type { MessageKey } from '../../../shared/locales'
import type { OwnedThreadRecord } from '../../../shared/ownedThreads'
import { useT } from '../../contexts/LocaleContext'
import { ActionTooltip } from '../ui/ActionTooltip'
import type { ContextMenuEntry } from '../ui/ContextMenu'
import { runConductorCheckIn } from './conductorProactive'
import { confirmAndArchiveConductor, toggleConductorPaused, useConductor } from './conductorThread'
import styles from './ConductorControls.module.css'

function toggle(): void {
  void toggleConductorPaused(() => runConductorCheckIn('resume'))
}

export function conductorMenuEntries(
  conductor: OwnedThreadRecord | null,
  t: (key: MessageKey) => string,
  close: () => void = () => {}
): ContextMenuEntry[] {
  if (!conductor) return []
  return [
    {
      label: t(conductor.paused ? 'conductor.resume' : 'conductor.pause'),
      icon: conductor.paused ? <Play size={14} aria-hidden /> : <Pause size={14} aria-hidden />,
      onClick: () => { close(); toggle() }
    },
    {
      label: t('conductor.archive'),
      icon: <Archive size={14} aria-hidden />,
      danger: true,
      onClick: () => { close(); void confirmAndArchiveConductor() }
    }
  ]
}

export function ConductorPausedComposer({ threadId, children }: { threadId: string; children: ReactNode }): JSX.Element {
  const t = useT()
  const conductor = useConductor()
  if (!conductor?.paused || conductor.threadId !== threadId) return <>{children}</>
  return (
    <div className={styles.root} data-testid="conductor-paused-bar">
      <div className={styles.hidden} aria-hidden="true" inert>
        {children}
      </div>
      <div className={styles.overlay}>
        <ActionTooltip label={t('conductor.resume')}>
          <button
            type="button"
            className={styles.button}
            aria-label={t('conductor.resume')}
            data-testid="conductor-paused-bar-resume"
            onClick={toggle}
          >
            <Pause size={14} strokeWidth={2.2} className={styles.icon} aria-hidden />
            <span>{t('conductor.paused')}</span>
          </button>
        </ActionTooltip>
      </div>
    </div>
  )
}

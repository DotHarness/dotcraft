import type { JSX, ReactNode } from 'react'
import { Pause, Play, Plus, Settings2, Trash2 } from 'lucide-react'
import type { MessageKey } from '../../../shared/locales'
import { isAllProjectsConductor, type OwnedThreadRecord } from '../../../shared/ownedThreads'
import { useT } from '../../contexts/LocaleContext'
import { getThreadConversation } from '../../stores/conversationStore'
import { useOwnedChannelMessages } from '../../stores/ownedChannelStore'
import { useThreadAcrossWorkspaces } from '../../stores/ownedThreadActivityStore'
import { ActionTooltip } from '../ui/ActionTooltip'
import type { ContextMenuEntry } from '../ui/ContextMenu'
import { runConductorCheckIn } from './conductorProactive'
import { confirmAndDeleteConductor, toggleConductorPaused, useConductor, useConductorByThread } from './conductorThread'
import { openNewSpace, openSpaceSettings } from './spaceDialogs'
import styles from './ConductorControls.module.css'

type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string

export function toggleConductor(record: OwnedThreadRecord): void {
  void toggleConductorPaused(record, () => runConductorCheckIn('resume', record.threadId))
}

function newSpaceItem(t: Translate, close: () => void): ContextMenuEntry {
  return { label: t('conductor.space.new'), icon: <Plus size={14} aria-hidden />, onClick: () => { close(); openNewSpace() } }
}

export function useConductorDestinationMenu(open: boolean, close: () => void): ContextMenuEntry[] {
  const t = useT()
  const conductor = useConductor()
  const threadId = open ? conductor?.threadId : undefined
  const thread = useThreadAcrossWorkspaces(threadId)
  const messages = useOwnedChannelMessages(threadId)
  if (!open) return []

  const conversation = threadId ? getThreadConversation(threadId)?.getState() : undefined
  const started = conversation?.turnStatus === 'running'
    || conversation?.turns.length
    || thread?.runtime?.running
    || thread?.turnCount
    || messages.length
  return conductor && started ? conductorMenuEntries(conductor, t, close) : [newSpaceItem(t, close)]
}

export function conductorMenuEntries(
  conductor: OwnedThreadRecord | null,
  t: Translate,
  close: () => void = () => {}
): ContextMenuEntry[] {
  if (!conductor) return []
  const allProjects = isAllProjectsConductor(conductor)
  return [
    ...(allProjects ? [newSpaceItem(t, close)] : []),
    { label: t('conductor.space.edit'), icon: <Settings2 size={14} aria-hidden />, onClick: () => { close(); openSpaceSettings(conductor) } },
    { type: 'separator' },
    {
      label: t(conductor.paused ? 'conductor.resume' : 'conductor.pause'),
      icon: conductor.paused ? <Play size={14} aria-hidden /> : <Pause size={14} aria-hidden />,
      onClick: () => { close(); toggleConductor(conductor) }
    },
    {
      label: t('conductor.delete'),
      icon: <Trash2 size={14} aria-hidden />,
      danger: true,
      onClick: () => { close(); void confirmAndDeleteConductor(conductor) }
    }
  ]
}

export function conductorLabel(record: OwnedThreadRecord, t: Translate): string {
  return isAllProjectsConductor(record) ? t('conductor.space.allProjects') : record.title
}

export function ConductorPausedComposer({ threadId, children }: { threadId: string; children: ReactNode }): JSX.Element {
  const t = useT()
  const conductor = useConductorByThread(threadId)
  if (!conductor?.paused) return <>{children}</>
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
            onClick={() => toggleConductor(conductor)}
          >
            <Pause size={14} strokeWidth={2.2} className={styles.icon} aria-hidden />
            <span>{t('conductor.paused')}</span>
          </button>
        </ActionTooltip>
      </div>
    </div>
  )
}

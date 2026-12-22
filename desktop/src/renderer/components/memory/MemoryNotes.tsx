import { Bot, Folder, Library, UserRound } from 'lucide-react'
import type { JSX } from 'react'
import { useT } from '../../contexts/LocaleContext'
import { useWorkspaceProjectsStore } from '../../stores/workspaceProjectsStore'
import { projectIcon, projectLabel } from '../conversation/workspaceProjectMenu'
import type { MemoryStore } from './data/stores'
import styles from './MemoryNotes.module.css'

const STORE_ICONS = { personal: UserRound, scope: Bot, attached: Library } as const

function Owner({ store }: { store: MemoryStore }): JSX.Element {
  const t = useT()
  const project = useWorkspaceProjectsStore((state) => state.projects.find((candidate) => candidate.state === 'foreground'))
  if (store.kind === 'workspace') {
    return (
      <span className={styles.owner}>
        {project ? projectIcon(project) : <Folder size={14} strokeWidth={1.8} aria-hidden />}
        <span className={styles.name}>{project ? projectLabel(project) : t('memory.store.workspace')}</span>
      </span>
    )
  }
  const Icon = STORE_ICONS[store.kind]
  return (
    <span className={styles.owner}>
      <Icon size={14} strokeWidth={1.8} aria-hidden />
      <span className={styles.name}>{store.kind === 'personal' ? t('memory.store.personal') : store.displayName}</span>
    </span>
  )
}

export function MemoryNotes({ store, type, name, readOnly = false }: {
  store: MemoryStore
  type: string
  name?: string
  readOnly?: boolean
}): JSX.Element {
  const t = useT()
  return (
    <span className={styles.notes}>
      <Owner store={store} />
      {type ? <span className={styles.note}>#{type}</span> : null}
      {name ? <span className={styles.name}>{name}</span> : null}
      {readOnly ? <span className={styles.note}>{t('memory.dialog.readOnly')}</span> : null}
    </span>
  )
}

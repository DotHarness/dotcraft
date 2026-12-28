import { Bot, Folder, Library, MessageCircle, UserRound } from 'lucide-react'
import type { JSX, ReactNode } from 'react'
import { useT } from '../../contexts/LocaleContext'
import type { WorkspaceProjectSummary } from '../../../shared/workspaceProjects'
import { projectIcon } from '../conversation/workspaceProjectMenu'
import { memoryProjectLabel } from './data/memoryProjects'
import type { MemoryStore } from './data/stores'
import styles from './MemoryNotes.module.css'

const STORE_ICONS = { personal: UserRound, scope: Bot, attached: Library } as const

export function memoryProjectIcon(project: WorkspaceProjectSummary | undefined): ReactNode {
  if (!project) return <Folder size={14} strokeWidth={1.8} aria-hidden />
  return project.kind === 'chat' ? <MessageCircle size={14} strokeWidth={1.8} aria-hidden /> : projectIcon(project)
}

function Owner({ icon, name }: { icon: ReactNode; name: string }): JSX.Element {
  return <span className={styles.owner}>{icon}<span className={styles.name}>{name}</span></span>
}

export function ProjectNotes({ project }: { project: WorkspaceProjectSummary }): JSX.Element {
  return <span className={styles.notes}><ProjectOwner project={project} /></span>
}

function ProjectOwner({ project }: { project: WorkspaceProjectSummary | undefined }): JSX.Element {
  const t = useT()
  return <Owner icon={memoryProjectIcon(project)} name={project ? memoryProjectLabel(project, t) : t('memory.store.workspace')} />
}

export function MemoryNotes({ store, project, type, name, readOnly = false }: {
  store: MemoryStore
  project?: WorkspaceProjectSummary
  type: string
  name?: string
  readOnly?: boolean
}): JSX.Element {
  const t = useT()
  const owner = (): JSX.Element => {
    if (store.kind === 'workspace') return <ProjectOwner project={project} />
    const Icon = STORE_ICONS[store.kind]
    return <Owner icon={<Icon size={14} strokeWidth={1.8} aria-hidden />} name={store.kind === 'personal' ? t('memory.store.personal') : store.displayName} />
  }
  const placeOf = (): string | undefined => {
    if (!project || store.kind === 'workspace') return undefined
    return store.kind === 'scope' ? memoryProjectLabel(project, t) : project.remote?.serverName
  }
  const place = placeOf()
  return (
    <span className={styles.notes}>
      {owner()}
      {place ? <span className={styles.name}>{place}</span> : null}
      {type ? <span className={styles.note}>#{type}</span> : null}
      {name ? <span className={styles.name}>{name}</span> : null}
      {readOnly ? <span className={styles.note}>{t('memory.dialog.readOnly')}</span> : null}
    </span>
  )
}

import type { JSX } from 'react'
import type { WorkspaceProjectSummary } from '../../../../shared/workspaceProjects'
import type { MemoryEntry, MemoryStore } from '../data/stores'
import { MemoryNotes } from '../MemoryNotes'
import styles from './MemoryLine.module.css'

export function MemoryLine({ entry, store, project, when, onOpen }: {
  entry: MemoryEntry
  store: MemoryStore
  project?: WorkspaceProjectSummary
  when: string
  onOpen(): void
}): JSX.Element {
  return (
    <button type="button" className={styles.line} onClick={onOpen}>
      <span className={styles.text}>{entry.description || entry.name}</span>
      <span className={styles.when}>{when}</span>
      <span className={styles.notes}>
        <MemoryNotes store={store} project={project} type={entry.type} name={entry.description ? entry.name : undefined} />
      </span>
    </button>
  )
}

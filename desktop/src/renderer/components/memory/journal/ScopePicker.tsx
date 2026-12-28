import { Folders, UserRound } from 'lucide-react'
import type { JSX } from 'react'
import { useT } from '../../../contexts/LocaleContext'
import { Select, type SelectOption } from '../../ui/Select'
import { memoryProjectLabel, type MemoryProject } from '../data/memoryProjects'
import { memoryProjectIcon } from '../MemoryNotes'
import { projectScope, type JournalScope } from './journalScope'
import styles from './ScopePicker.module.css'

export function ScopePicker({ projects, personal, value, onChange }: {
  projects: readonly MemoryProject[]
  personal: boolean
  value: JournalScope
  onChange(scope: JournalScope): void
}): JSX.Element {
  const t = useT()
  const options: SelectOption<JournalScope>[] = [
    { value: 'all', label: t('archivedThreads.project.all'), icon: <Folders size={14} strokeWidth={1.8} aria-hidden /> },
    ...(personal ? [{ value: 'personal' as const, label: t('memory.store.personal'), icon: <UserRound size={14} strokeWidth={1.8} aria-hidden /> }] : []),
    ...projects.map((project) => ({
      value: projectScope(project),
      label: memoryProjectLabel(project.summary, t),
      icon: memoryProjectIcon(project.summary)
    }))
  ]
  return (
    <div className={styles.picker}>
      <Select value={value} options={options} ariaLabel={t('memory.journal.scope')} menuAlign="end" onValueChange={onChange} />
    </div>
  )
}

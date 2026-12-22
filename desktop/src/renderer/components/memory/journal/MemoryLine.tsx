import type { JSX } from 'react'
import { useT } from '../../../contexts/LocaleContext'
import type { MemoryEntry } from '../data/stores'
import styles from './MemoryLine.module.css'

export function MemoryLine({ entry, declared, store, when, onOpen }: {
  entry: MemoryEntry
  declared: boolean
  store: string
  when: string
  onOpen(): void
}): JSX.Element {
  const t = useT()
  const notes = [entry.description ? entry.name : null, declared ? entry.type : t('memory.untyped'), store]
  return (
    <button type="button" className={styles.line} onClick={onOpen}>
      <span className={styles.text}>{entry.description || entry.name}</span>
      <span className={styles.when}>{when}</span>
      <span className={styles.notes} title={declared ? undefined : t('memory.undeclaredType')}>
        {notes.filter((note) => note != null).join(' · ')}
      </span>
    </button>
  )
}

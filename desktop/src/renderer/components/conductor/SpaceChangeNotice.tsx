import { Fragment, type JSX, type ReactNode } from 'react'
import type { ConductorSpaceChanges } from '../../../shared/ownedThreads'
import type { MessageKey } from '../../../shared/locales'
import { useLocale, useT } from '../../contexts/LocaleContext'
import { useConductorByThread } from './conductorThread'
import { openSpaceSettings } from './spaceDialogs'
import styles from './SpaceChangeNotice.module.css'

const VALUE_TOKEN = '\u0000'

export function SpaceChangeNotice({ changes, threadId }: {
  changes: ConductorSpaceChanges
  threadId: string | undefined
}): JSX.Element {
  const t = useT()
  const locale = useLocale()
  const record = useConductorByThread(threadId)

  const named = (key: MessageKey, variable: string, names: string[]): ReactNode => {
    const [before, after] = t(key, { [variable]: VALUE_TOKEN }).split(VALUE_TOKEN)
    const parts = new Intl.ListFormat(locale, { type: 'conjunction' }).formatToParts(names)
    return (
      <>
        {before}
        {parts.map((part, index) => part.type === 'element'
          ? <span key={index} className={styles.name}>{part.value}</span>
          : <Fragment key={index}>{part.value}</Fragment>)}
        {after}
      </>
    )
  }
  const lines: ReactNode[] = []
  if (changes.name) lines.push(named('conductor.space.notice.renamed', 'name', [changes.name]))
  if (changes.addedProjects) lines.push(named('conductor.space.notice.added', 'projects', changes.addedProjects.map((project) => project.name)))
  if (changes.removedProjects) lines.push(named('conductor.space.notice.removed', 'projects', changes.removedProjects.map((project) => project.name)))
  if (changes.instructions) lines.push(t('conductor.space.notice.instructions'))

  return (
    <div className={styles.notice}>
      <span className={styles.content}>
        <span className={styles.text}>
          {lines.map((line, index) => <Fragment key={index}>{index > 0 ? ' · ' : null}{line}</Fragment>)}
        </span>
        {record?.scope ? (
          <button
            type="button"
            className={styles.manage}
            onClick={() => openSpaceSettings(record, changes.addedProjects || changes.removedProjects ? 'projects' : 'general')}
          >
            {t('conductor.space.notice.manage')}
          </button>
        ) : null}
      </span>
    </div>
  )
}

import { Ellipsis } from 'lucide-react'
import { useState, type JSX } from 'react'
import { forgePullKey } from '../../../../shared/forgeReferences'
import { useT } from '../../../contexts/LocaleContext'
import { useThreadPulls } from '../../../stores/threadPulls'
import { PullRequestLink, type ChatPull } from '../forgeReferences/PullRequestLink'
import { GLYPH, Row, Section } from './SummaryRows'
import styles from './PullRequestsSection.module.css'

const VISIBLE_LIMIT = 5

export function ThreadPullRequests({ threadId, workspacePath, followedProjectId }: {
  threadId: string
  workspacePath?: string
  followedProjectId?: string
}): JSX.Element | null {
  const pulls = useThreadPulls(threadId, followedProjectId)
  if (!pulls.length) return null
  const rows = pulls.map((pull) => ({ pull, threadId, workspacePath }))
  if (followedProjectId == null) return <PullRequestsSection key={threadId} sectionKey="pull-requests" rows={rows} />
  return (
    <div className={`${styles.compact} dc-scrollbar-stable`}>
      <PullRequestsSection key={threadId} sectionKey="followed-pull-requests" rows={rows} defaultExpanded={false} />
    </div>
  )
}

export function PullRequestsSection({ rows, sectionKey, defaultExpanded }: {
  rows: readonly ChatPull[]
  sectionKey: string
  defaultExpanded?: boolean
}): JSX.Element | null {
  const t = useT()
  const [showAll, setShowAll] = useState(false)
  if (!rows.length) return null

  const ordered = [
    ...rows.filter(({ pull }) => pull.state !== 'merged'),
    ...rows.filter(({ pull }) => pull.state === 'merged')
  ]
  const visible = showAll ? ordered : ordered.slice(0, VISIBLE_LIMIT)
  const link = (row: ChatPull): JSX.Element => <PullRequestLink key={`${row.threadId}:${forgePullKey(row.pull)}`} {...row} />

  return (
    <Section
      sectionKey={sectionKey}
      title={t('summary.pullRequests')}
      count={rows.length}
      defaultExpanded={defaultExpanded}
    >
      {visible.map(link)}
      {ordered.length > VISIBLE_LIMIT ? (
        <Row
          leading={<Ellipsis {...GLYPH} />}
          label={t(showAll ? 'summary.showLess' : 'threadList.showMore')}
          muted
          interaction="foreground"
          onClick={() => setShowAll(!showAll)}
        />
      ) : null}
    </Section>
  )
}

import { useCallback, useMemo, useState, type JSX, type ReactNode } from 'react'
import { forgePullKey, type ForgePullSummary } from '../../../shared/forgeReferences'
import type { OwnedThreadRecord } from '../../../shared/ownedThreads'
import { normalizeWorkspaceProjectKey } from '../../../shared/workspaceProjectKey'
import { useT } from '../../contexts/LocaleContext'
import { useLinkedChats } from '../../stores/linkedChatsStore'
import { openSpace, useActiveSpace } from '../../stores/spaceStore'
import { usePendingThreadPulls } from '../../stores/threadPulls'
import { useThreadStore } from '../../stores/threadStore'
import { addToast } from '../../stores/toastStore'
import { requestUsage } from '../../stores/usageConnectionStore'
import type { UsageHistoryWire, UsageThreadWire } from '../../stores/usageStore'
import { useWorkspaceProjectsStore } from '../../stores/workspaceProjectsStore'
import { openThread } from '../../utils/desktopNavigation'
import { isThreadRuntimeActive } from '../../utils/threadRuntime'
import { isForegroundThreadListForProject, projectIdentity, visibleProjectThreads } from '../sidebar/projectThreads'
import { formatCompactCount } from '../../utils/formatCompactCount'
import { localTzOffsetMinutes } from '../../utils/localDay'
import { FileDiffStats } from '../conversation/FileDiffStats'
import { TokenActivityHeatmap } from '../settings/profile/TokenActivityHeatmap'
import { SettingsGroup } from '../settings/SettingsGroup'
import { SettingsPageHeader } from '../settings/SettingsPageHeader'
import { useUsageRefresh } from '../settings/usage/useUsageRefresh'
import { ChartEmpty, ChartError } from '../settings/usage/UsageChartParts'
import { buildChartSeries } from '../settings/usage/chartSeries'
import { usageKeyLabel } from '../settings/usage/usageLabels'
import usageStyles from '../settings/usage/usage.module.css'
import { Skeleton } from '../ui/Skeleton'
import { conductorLabel } from './ConductorControls'
import { SpaceMarker } from './SpaceMarker'
import { linkedChatKey, usePullsByChat } from './linkedChatPulls'
import styles from './SpaceSettingsDialog.module.css'

const COLLAPSED_ROWS = 5

interface SpaceUsage {
  rows: UsageThreadWire[]
  history: UsageHistoryWire
}

export function SpaceUsageSection({ record, onOpenChat }: { record: OwnedThreadRecord; onOpenChat: () => void }): JSX.Element {
  const t = useT()
  const { threadId } = record
  const [usage, setUsage] = useState<SpaceUsage | null>(null)
  const [failed, setFailed] = useState(false)
  const load = useCallback(async () => {
    try {
      const [{ threads }, history] = await Promise.all([
        requestUsage<{ threads: UsageThreadWire[] }>('usage/threads', { startedByThreadId: threadId }),
        requestUsage<UsageHistoryWire>('usage/history', {
          metric: 'tokens', groupBy: 'tokenType', tzOffsetMinutes: localTzOffsetMinutes(), startedByThreadId: threadId
        })
      ])
      setUsage({ rows: threads, history })
      setFailed(false)
    } catch {
      setFailed(true)
    }
  }, [threadId])
  useUsageRefresh(load)

  return (
    <>
      <SettingsPageHeader title={t('conductor.space.usage')} />
      {usage?.rows.length ? (
        <UsageContent record={record} usage={usage} onOpenChat={onOpenChat} />
      ) : usage ? (
        <div className={usageStyles.frame}><ChartEmpty message={t('conductor.space.usage.empty')} /></div>
      ) : failed ? (
        <div className={usageStyles.frame}>
          <ChartError message={t('settings.usage.loadError')} retryLabel={t('settings.usage.retry')} onRetry={() => void load()} />
        </div>
      ) : (
        <Skeleton height={280} radius={12} />
      )}
    </>
  )
}

function UsageContent({ record, usage: { rows, history }, onOpenChat }: {
  record: OwnedThreadRecord
  usage: SpaceUsage
  onOpenChat: () => void
}): JSX.Element {
  const t = useT()
  const { threadId } = record
  const active = useActiveSpace()
  const [expanded, setExpanded] = useState(false)
  const projects = useWorkspaceProjectsStore((state) => state.projects)
  const chatWorkspace = useWorkspaceProjectsStore((state) => state.chat)
  const linked = useLinkedChats(threadId)
  const attributed = useMemo(() => {
    const local = new Map(projects.filter((project) => project.kind === 'local')
      .map((project) => [normalizeWorkspaceProjectKey(project.path), project]))
    if (chatWorkspace) local.set(normalizeWorkspaceProjectKey(chatWorkspace.path), chatWorkspace)
    const runtimes = new Map([...local.values()].map((project) => [
      projectIdentity(project), new Map(visibleProjectThreads(project.threads).map((thread) => [thread.id, thread.runtime]))
    ]))
    const links = new Map(linked.map((chat) => [linkedChatKey(chat), chat]))
    const spacePath = normalizeWorkspaceProjectKey(record.workspacePath)
    return rows.map((row) => {
      const path = normalizeWorkspaceProjectKey(row.workspacePath)
      const project = local.get(path)
      const projectId = project ? projectIdentity(project) : path
      const key = linkedChatKey({ projectId, threadId: row.threadId })
      const chat = links.get(key)
      const own = row.threadId === threadId && path === spacePath
      const runtime = runtimes.get(projectId)?.get(row.threadId)
      const needsLookup = path !== spacePath && !chat?.pulls
      const connectionKey = needsLookup && project?.loaded ? project.connectionKey : undefined
      return {
        ...row, projectId, key, own, runtime, connectionKey, offline: needsLookup && !connectionKey,
        status: chat?.status, pulls: chat?.pulls, git: chat?.git
      }
    })
  }, [rows, projects, chatWorkspace, linked, threadId, record.workspacePath])
  const { pullsByChat, probes } = usePullsByChat(attributed)

  const madeByThread = new Map<string, readonly ForgePullSummary[]>(attributed.map(({ key }) => [
    key, (pullsByChat.get(key) ?? []).filter((pull) => pull.state !== 'closed')
  ]))
  const pulls = [...new Map([...madeByThread.values()].flat().map((pull) => [forgePullKey(pull), pull])).values()]
  const additions = pulls.reduce((sum, pull) => sum + (pull.additions ?? 0), 0)
  const deletions = pulls.reduce((sum, pull) => sum + (pull.deletions ?? 0), 0)
  const pending = usePendingThreadPulls(attributed)
  const incomplete = attributed.some((row) => row.offline && !pullsByChat.has(row.key))
  const unknown = (incomplete || pending) && pulls.length === 0
  const chatsDone = useThreadStore((state) => attributed.filter((row) => {
    if (row.own || row.status === 'running' || row.status === 'waitingForInput') return false
    const id = row.threadId
    const live = isForegroundThreadListForProject(state.threadListProjectKey, row.projectId)
    if (live && (state.runningTurnThreadIds.has(id) || state.pendingApprovalThreadIds.has(id)
      || state.pendingUserInputThreadIds.has(id) || state.pendingPlanConfirmationThreadIds.has(id))) return false
    const runtime = live ? state.runtimeSnapshots.get(id) ?? row.runtime : row.runtime
    return !isThreadRuntimeActive(runtime) && !runtime?.waitingOnApproval && !runtime?.waitingOnInput && !runtime?.waitingOnPlanConfirmation
  }).length)
  const total = rows.reduce((sum, row) => sum + row.totalTokens, 0)
  const series = buildChartSeries(history)

  async function open(row: typeof attributed[number]): Promise<void> {
    try {
      if (!row.own) await openThread(row.threadId, row.workspacePath, { includeArchived: row.archived })
      else if (active !== threadId) openSpace(record)
      onOpenChat()
    } catch (error) {
      addToast(error instanceof Error ? error.message : String(error), 'error')
    }
  }

  return (
    <>
      {probes}
      <SettingsGroup
        title={t('conductor.space.usage.activity')}
        description={incomplete ? t('conductor.space.usage.incompletePulls') : undefined}
        framed={false}
      >
        <div className={styles.activity}>
          <dl className={styles.figures}>
            <Figure label={t('conductor.space.usage.chatsDone')}>{chatsDone.toLocaleString()}</Figure>
            <Figure label={t('summary.pullRequests')}>{unknown ? '—' : pulls.length.toLocaleString()}</Figure>
            <Figure label={t('conductor.space.usage.codeChanges')}>
              {unknown ? '—' : additions || deletions ? <FileDiffStats additions={additions} deletions={deletions} /> : 0}
            </Figure>
          </dl>
          <div className={styles.heatmap}>
            <span>{t('settings.profile.heatmap.title')}</span>
            <TokenActivityHeatmap days={history.days.map((day) => ({ date: day.date, totalTokens: day.total }))} mode="daily" />
          </div>
        </div>
      </SettingsGroup>
      <SettingsGroup
        title={t('settings.usage.threads.col.tokens')}
        headerAction={<span className={styles.tokenTotal} title={total.toLocaleString()}>{formatCompactCount(total)}</span>}
        framed={false}
      >
        <div className={styles.tokenBar} aria-hidden>
          {series.map((entry) => <span key={entry.key} style={{ flexGrow: entry.total, background: entry.color }} />)}
        </div>
        <ul className={`${usageStyles.legend} ${styles.tokenLegend}`}>
          {series.map((entry) => (
            <li key={entry.key} className={usageStyles.legendItem}>
              <span className={usageStyles.legendSwatch} style={{ background: entry.color }} />
              {usageKeyLabel(t, 'tokenType', entry.key)}
              <span className={styles.tokenValue} title={entry.total.toLocaleString()}>{formatCompactCount(entry.total)}</span>
            </li>
          ))}
        </ul>
      </SettingsGroup>
      <div className={usageStyles.frame}>
        <table className={usageStyles.table}>
          <thead>
            <tr>
              <th className={usageStyles.threadCell}>{t('settings.usage.threads.col.thread')}</th>
              <th className={usageStyles.numeric}>{t('summary.pullRequests')}</th>
              <th className={usageStyles.numeric}>{t('settings.usage.threads.col.tokens')}</th>
              <th className={usageStyles.numeric}>{t('conductor.space.usage.share')}</th>
            </tr>
          </thead>
          <tbody>
            {(expanded ? attributed : attributed.slice(0, COLLAPSED_ROWS)).map((row) => {
              const { key, own } = row
              const title = own ? conductorLabel(record, t) : row.title?.trim() || t('settings.usage.threads.untitled')
              const made = madeByThread.get(key)?.length ?? 0
              return (
                <tr key={key}>
                  <td className={usageStyles.threadCell}>
                    <button type="button" className={`${usageStyles.threadButton} ${own ? usageStyles.conductorButton : ''}`} title={title} onClick={() => void open(row)}>
                      {own && <SpaceMarker record={record} size={14} />}
                      {title}
                    </button>
                  </td>
                  <td className={`${usageStyles.numeric} ${made ? '' : usageStyles.threadMeta}`}>{made || '—'}</td>
                  <td className={usageStyles.numeric} title={row.totalTokens.toLocaleString()}>{formatCompactCount(row.totalTokens)}</td>
                  <td className={usageStyles.numeric}>{formatShare(row.totalTokens, total)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {rows.length > COLLAPSED_ROWS && (
          <div className={usageStyles.tableFooter}>
            <button type="button" className={usageStyles.tableFooterButton} onClick={() => setExpanded((value) => !value)}>
              {expanded ? t('settings.usage.threads.seeLess') : t('settings.usage.threads.seeMore')}
            </button>
          </div>
        )}
      </div>
    </>
  )
}

function Figure({ label, children }: { label: string; children: ReactNode }): JSX.Element {
  return (
    <div className={styles.figure}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  )
}

function formatShare(value: number, total: number): string {
  const percent = total > 0 ? (value / total) * 100 : 0
  return percent > 0 && percent < 1 ? '<1%' : `${Math.round(percent)}%`
}

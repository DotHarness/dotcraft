import { useEffect, useState } from 'react'
import { Pause, Pencil, Play, Target, Trash2 } from 'lucide-react'
import { useLocale, useT } from '../../contexts/LocaleContext'
import type { ThreadGoal } from '../../types/thread'
import { formatGoalRailProgress, isResumableGoalStatus } from '../../utils/threadGoal'
import { ActionTooltip } from '../ui/ActionTooltip'
import { IconButton } from '../ui/IconButton'
import { Spinner } from '../ui/Spinner'
import styles from './ThreadGoalRail.module.css'

export type GoalRailBusyAction = 'clear' | 'status' | 'edit' | null

export interface ThreadGoalRailProps {
  goal: ThreadGoal
  busyAction?: GoalRailBusyAction
  attachedBelow?: boolean
  nowMs?: number
  onEdit: () => void
  onPause: () => void
  onResume: () => void
  onClear: () => void
}

export function ThreadGoalRail({
  goal,
  busyAction = null,
  attachedBelow = false,
  nowMs: fixedNowMs,
  onEdit,
  onPause,
  onResume,
  onClear
}: ThreadGoalRailProps): JSX.Element {
  const t = useT()
  const locale = useLocale()
  const [tickNowMs, setTickNowMs] = useState(() => Date.now())

  useEffect(() => {
    if (fixedNowMs !== undefined || goal.status !== 'active') return undefined
    setTickNowMs(Date.now())
    const timer = window.setInterval(() => setTickNowMs(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [fixedNowMs, goal.status, goal.updatedAt])

  const isBusy = busyAction !== null
  const canPause = goal.status === 'active'
  const canResume = isResumableGoalStatus(goal.status)
  const effectiveNow = fixedNowMs ?? tickNowMs
  const progress = formatGoalRailProgress(goal, effectiveNow, locale)
  const summaryLabel = t(`goal.summary.${goal.status}`)

  return (
    <div
      data-testid="thread-goal-rail"
      data-goal-status={goal.status}
      className={attachedBelow ? `${styles.frame} ${styles.attachedBelow}` : styles.frame}
    >
      <div className={styles.row}>
        <button
          type="button"
          className={styles.mainButton}
          disabled={isBusy}
          onClick={onEdit}
          aria-label={t('goal.pill.aria', { status: summaryLabel })}
        >
          <span className={styles.icon} aria-hidden>
            <Target size={14} strokeWidth={1.9} />
          </span>
          <span className={styles.status}>{summaryLabel}</span>
          <ActionTooltip
            label={goal.objective}
            placement="top"
            wrapperStyle={{ display: 'flex', minWidth: 0, flex: '0 1 auto', overflow: 'hidden' }}
          >
            <span className={styles.objectiveWrap}>
              <span className={styles.objective}>
                {goal.objective}
                {goal.objective.trim().length > 0 && <span aria-hidden> •</span>}
              </span>
            </span>
          </ActionTooltip>
          <span className={styles.metric} data-testid="thread-goal-rail-metric">
            {progress}
          </span>
        </button>

        <div className={styles.actions}>
          {busyAction === 'clear' ? (
            <span className={styles.actionSpinner} aria-busy>
              <Spinner size={13} />
            </span>
          ) : (
            <IconButton
              icon={<Trash2 size={13} strokeWidth={1.9} aria-hidden />}
              label={t('goal.action.clearTooltip')}
              tooltipLabel={t('goal.action.clearTooltip')}
              tooltipPlacement="top"
              size={24}
              radius={6}
              disabled={isBusy}
              onClick={onClear}
            />
          )}

          {(canPause || canResume) && (
            busyAction === 'status' ? (
              <span className={styles.actionSpinner} aria-busy>
                <Spinner size={13} />
              </span>
            ) : (
              <IconButton
                icon={canPause
                  ? <Pause size={13} strokeWidth={1.9} aria-hidden />
                  : <Play size={13} strokeWidth={1.9} aria-hidden />}
                label={t(canPause ? 'goal.action.pauseTooltip' : 'goal.action.resumeTooltip')}
                tooltipLabel={t(canPause ? 'goal.action.pauseTooltip' : 'goal.action.resumeTooltip')}
                tooltipPlacement="top"
                size={24}
                radius={6}
                disabled={isBusy}
                onClick={canPause ? onPause : onResume}
              />
            )
          )}

          <IconButton
            icon={<Pencil size={13} strokeWidth={1.9} aria-hidden />}
            label={t('goal.action.edit')}
            tooltipLabel={t('goal.action.edit')}
            tooltipPlacement="top"
            size={24}
            radius={6}
            disabled={isBusy}
            onClick={onEdit}
          />
        </div>
      </div>
    </div>
  )
}

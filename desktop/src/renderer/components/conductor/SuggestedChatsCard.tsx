import { useState, type JSX } from 'react'
import { ArrowUpRight, Check, CornerDownLeft } from 'lucide-react'
import type { ThreadTask, ThreadTaskState } from '../../../shared/threadTasks'
import { useT } from '../../contexts/LocaleContext'
import { useLinkedChats } from '../../stores/linkedChatsStore'
import { useThreadTasks } from '../../stores/threadTasksStore'
import { addToast } from '../../stores/toastStore'
import { openThread } from '../sidebar/projectConnectionActions'
import { Button } from '../ui/Button'
import { Spinner } from '../ui/Spinner'
import { openFollowedChat } from './followedChats'
import css from './SuggestedChatsCard.module.css'

const SHOWN_STATES = new Set<ThreadTaskState>(['pending', 'starting', 'started', 'failed'])

function canStart(task: ThreadTask): boolean {
  return task.state === 'pending' || task.state === 'failed'
}

export function SuggestedChatsCard({ threadId, callIds }: { threadId: string; callIds: readonly string[] }): JSX.Element | null {
  const t = useT()
  const snapshot = useThreadTasks(threadId)
  const linked = useLinkedChats(threadId)
  const [startingIds, setStartingIds] = useState<ReadonlySet<string>>(new Set())
  const tasks = (snapshot?.tasks ?? []).filter((task) =>
    task.kind === 'proposal' && task.toolCallId !== undefined && callIds.includes(task.toolCallId) && SHOWN_STATES.has(task.state)
  )
  if (tasks.length === 0) return null
  const waiting = tasks.filter((task) => canStart(task) && !startingIds.has(task.id))

  async function start(chosen: ThreadTask[]): Promise<void> {
    const ids = chosen.map((task) => task.id)
    setStartingIds((current) => new Set([...current, ...ids]))
    try {
      const results = await window.api.threadTasks.start({ threadId, taskIds: ids })
      for (const result of results) {
        if (!result.ok) addToast(t('threadTask.startFailed', { error: result.error ?? '' }), 'error')
      }
    } catch (error) {
      addToast(t('threadTask.startFailed', { error: error instanceof Error ? error.message : String(error) }), 'error')
    } finally {
      setStartingIds((current) => new Set([...current].filter((id) => !ids.includes(id))))
    }
  }

  function open(childThreadId: string, projectId: string | undefined): void {
    const chat = linked.find((candidate) => candidate.threadId === childThreadId)
    if (chat) openFollowedChat(threadId, chat, t)
    else void openThread(childThreadId, projectId)
  }

  return (
    <section className={css.card} aria-label={t('conductor.suggestions.title')}>
      <p className={css.label}>{t('conductor.suggestions.title')}</p>
      <ul className={css.rows}>
        {tasks.map((task) => {
          const startedId = task.state === 'started' ? task.childThreadId : undefined
          const starting = task.state === 'starting' || (canStart(task) && startingIds.has(task.id))
          return (
            <li key={task.id}>
              <button
                type="button"
                className={css.row}
                data-state={task.state}
                aria-busy={starting || undefined}
                aria-disabled={starting || undefined}
                onClick={() => {
                  if (starting) return
                  if (startedId) open(startedId, task.targetProjectId)
                  else void start([task])
                }}
              >
                <span className={css.text}>
                  <span className={css.heading}>
                    <span className={css.title}>{task.title}</span>
                    {task.targetProjectName ? <span className={css.project}>{task.targetProjectName}</span> : null}
                  </span>
                  {task.description ? <span className={css.description}>{task.description}</span> : null}
                </span>
                <span className={css.mark}>
                  {starting ? <Spinner size={14} /> : startedId ? (
                    <>
                      <Check className={css.rest} size={15} aria-hidden />
                      <ArrowUpRight className={css.hover} size={15} aria-hidden />
                    </>
                  ) : <CornerDownLeft size={14} aria-hidden />}
                </span>
                <span className={css.srOnly}>{startedId ? t('threadActionCard.openChat') : t('threadTask.start')}</span>
              </button>
            </li>
          )
        })}
      </ul>
      {waiting.length > 1 ? (
        <div className={css.footer}>
          <Button variant="secondary" size="sm" onClick={() => { void start(waiting) }}>
            {t('conductor.suggestions.startAll', { count: waiting.length })}
          </Button>
        </div>
      ) : null}
    </section>
  )
}

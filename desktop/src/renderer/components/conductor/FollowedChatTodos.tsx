import { Circle, CircleCheck, CircleDot, CircleX } from 'lucide-react'
import type { JSX } from 'react'
import type { LinkedChatSummary, LinkedChatTodo } from '../../../shared/linkedChats'
import { useT } from '../../contexts/LocaleContext'
import { progressOf, todoWindow } from '../conversation/TurnTodoCard'
import styles from './FollowedChatTodos.module.css'

const HOVER_WINDOW_SIZE = 5
const ICON = { size: 14, strokeWidth: 1.8, 'aria-hidden': true } as const

export function hasActiveFollowedChatTodos(chat: LinkedChatSummary): boolean {
  if (chat.status !== 'running' && chat.status !== 'waitingForInput') return false
  if (!chat.todos?.length) return false
  const { done, total } = progressOf(chat.todos)
  return total > 0 && done < total
}

export function FollowedChatTodos({ todos, live }: {
  todos: readonly LinkedChatTodo[] | undefined
  live: boolean
}): JSX.Element | null {
  const t = useT()
  if (!todos?.length) return null
  const { done, total } = progressOf(todos)
  if (total === 0 || done >= total) return null

  const { visible, hiddenBefore, openAfter } = todoWindow(todos, HOVER_WINDOW_SIZE)
  const progressText = t('conversation.todo.progress', { done, total })

  return (
    <div className={styles.section} aria-label={`${t('conversation.todo.label')}, ${progressText}`}>
      <ul className={styles.list}>
        {hiddenBefore > 0 ? (
          <li className={styles.note}>
            {t(hiddenBefore === 1 ? 'conversation.todo.earlierSteps.one' : 'conversation.todo.earlierSteps.other', { count: hiddenBefore })}
          </li>
        ) : null}
        {visible.map((todo) => (
          <li key={todo.id} className={styles.item} data-status={todo.status}>
            <StepMark status={todo.status} live={live} />
            <span className={styles.text}>{todo.content}</span>
          </li>
        ))}
        {openAfter > 0 ? (
          <li className={styles.note}>
            {t(openAfter === 1 ? 'conversation.todo.moreToGo.one' : 'conversation.todo.moreToGo.other', { count: openAfter })}
          </li>
        ) : null}
      </ul>
    </div>
  )
}

function StepMark({ status, live }: { status: LinkedChatTodo['status']; live: boolean }): JSX.Element {
  return (
    <span className={styles.mark} data-status={status}>
      {status === 'completed' ? <CircleCheck {...ICON} />
        : status === 'cancelled' ? <CircleX {...ICON} />
          : status === 'in_progress' ? (live ? <StepSpinner /> : <CircleDot {...ICON} />)
            : <Circle {...ICON} />}
    </span>
  )
}

function StepSpinner(): JSX.Element {
  return (
    <svg className={`dc-spinner ${styles.spinner}`} width={ICON.size} height={ICON.size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle className="dc-spinner__track" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth={ICON.strokeWidth} />
      <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth={ICON.strokeWidth} strokeDasharray="47 63" />
    </svg>
  )
}

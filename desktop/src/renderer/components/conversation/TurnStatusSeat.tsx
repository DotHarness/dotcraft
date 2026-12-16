import type { DesktopPluginTurnStatusContext } from '@dotcraft/plugin'
import { useMemo, type JSX } from 'react'
import { DesktopPluginSurface } from '../desktopPlugins/DesktopPluginSurface'
import { useConversationThread } from './conversationAside/ConversationAside'
import { selectTurnTodoDraft, useConversationStore } from '../../stores/conversationStore'
import { useThreadStore } from '../../stores/threadStore'
import type { ConversationTurn } from '../../types/conversation'
import { resolveToolKind } from '../../utils/toolKind'
import { readPlanApprovalInput } from '../../utils/planApprovalInput'
import { openRunningWork } from './runningWorkFormat'
import { useRunningWork, useSummaryState } from './summary/store'
import { desktopSummaryServices } from './summary/summaryServices'
import { claimTurnTasks } from './turnTaskClaims'
import styles from './TurnStatusSeat.module.css'
import { TurnTodoCard } from './TurnTodoCard'

type TurnEndStatus = DesktopPluginTurnStatusContext['status']

export function TurnStatusSeat({ turn, leadingTurns, running, inReply = false }: {
  turn: ConversationTurn
  leadingTurns: readonly ConversationTurn[]
  running: boolean
  inReply?: boolean
}): JSX.Element {
  const workspacePath = useConversationThread()?.workspacePath ?? null
  const { id: turnId, threadId } = turn
  const foreground = useConversationStore.useThreadId() === threadId
  const foregroundPlan = useConversationStore((state) => foreground ? state.plan : null)
  const threadPlan = useSummaryState(desktopSummaryServices, foreground ? null : threadId)?.plan ?? null
  const snapshot = foreground ? foregroundPlan : threadPlan
  const status = turnEndStatus(running, turn.status)
  const approvalInput = readPlanApprovalInput(threadId)
  const implementsPlan = executesPlan(turn, approvalInput)
  const updatedTodos = wroteTodos(turn)
  const work = useRunningWork(desktopSummaryServices, threadId, status === 'running')
  const backgroundWork = useThreadStore((state) => state.runtimeSnapshots.get(threadId)?.hasBackgroundWork === true)
  const settled = status !== 'running' && !backgroundWork
  const context = useMemo<DesktopPluginTurnStatusContext>(
    () => ({
      workspacePath, threadId, turnId, status, settled,
      plan: snapshot && { title: snapshot.title, todos: snapshot.todos, implementsPlan, updatedTodos },
      runningTasks: { count: work.total, open: () => openRunningWork(work), claim: () => claimTurnTasks(turnId) }
    }),
    [workspacePath, threadId, turnId, status, settled, snapshot, implementsPlan, updatedTodos, work]
  )
  const responseImplementsPlan = implementsPlan || leadingTurns.some((member) => executesPlan(member, approvalInput))
  const responseUpdatedTodos = updatedTodos || leadingTurns.some(wroteTodos)
  const candidate = status === 'running' && !responseImplementsPlan ? selectTurnTodoDraft(turn) : null
  const draft = candidate && (candidate.saved ? !sameSteps(candidate.todos, snapshot?.todos) : !responseUpdatedTodos)
    ? candidate
    : null
  const checklist = draft
    ? { title: '', intro: draft.intro, todos: draft.todos, implementsPlan: false, updatedTodos: true }
    : snapshot && {
      title: snapshot.title,
      intro: snapshot.intro,
      todos: snapshot.todos,
      implementsPlan: responseImplementsPlan,
      updatedTodos: responseUpdatedTodos
    }
  const content = <>
    <TurnTodoCard threadId={threadId} turnId={turnId} status={status}
      waitingOnTasks={status === 'completed' && backgroundWork} plan={checklist} />
    <DesktopPluginSurface name="conversation.turn.status" context={context} />
  </>
  return inReply ? <div className={styles.reply}>{content}</div> : content
}

function executesPlan(turn: ConversationTurn, approvalInput: string | null): boolean {
  const inputId = turn.items.find((item) => item.type === 'userMessage' && item.deliveryMode !== 'guidance')?.clientUserMessageId
  return inputId != null && inputId === approvalInput
}

function wroteTodos(turn: ConversationTurn): boolean {
  return turn.items.some((item) =>
    item.type === 'toolCall' && item.success === true && resolveToolKind(item) === 'todoWrite')
}

function sameSteps(draft: readonly { content: string }[], saved: readonly { content: string }[] | undefined): boolean {
  return saved != null && saved.length === draft.length
    && saved.every((todo, index) => todo.content.trim() === draft[index].content)
}

function turnEndStatus(running: boolean, status: string): TurnEndStatus {
  if (running) return 'running'
  return status === 'completed' || status === 'failed' || status === 'cancelled' ? status : 'running'
}

import type { SessionThread, ThreadResumeCurrentState } from '@dotcraft/sdk/contracts'
import type { DotCraftWireClient } from '@dotcraft/sdk/wire'
import { contextUsageOf } from './contextUsage'
import { historyFromTurns, restoreEchoes, type ChatHistory } from './history'
import { OPENING_TURNS_PAGE, readTurnPage, turnPage } from './projectHistory'
import type { ChatDetail } from './state'
import { todoPlanOf } from './todoCard'

export async function restoreChat(
  client: DotCraftWireClient,
  threadId: string,
  knownActive: boolean,
  canPreview: () => boolean,
  preview: (history: ChatHistory) => void,
  profileName: (id: string) => Promise<string>,
  readPreview: <T>(read: () => Promise<T>) => Promise<T>,
  boundary: () => void,
): Promise<{ thread: SessionThread; detail: ChatDetail; currentState?: ThreadResumeCurrentState }> {
  const readHistory = async () => {
    const page = await readPreview(() => readTurnPage(client, threadId, null))
    const history = historyFromTurns(page.turns, page.nextCursor)
    if (canPreview()) preview(history)
    return history
  }
  // Unknown targets may be archived children; a query must establish that before activation.
  const header = knownActive ? null : await client.request('thread/read', { threadId })
  let thread: SessionThread
  let state: ThreadResumeCurrentState | undefined
  let history: ChatHistory
  if (header?.thread.status === 'archived') {
    thread = header.thread
    history = await readHistory()
  } else {
    try {
      const restored = await client.request('thread/resume', { threadId, initialTurnsPage: OPENING_TURNS_PAGE }, undefined, { onResponse: boundary })
      if (!restored.initialTurnsPage) throw new Error('Resume did not return the requested initial Turns page.')
      thread = restored.thread
      state = restored.currentState
      const page = turnPage(restored.initialTurnsPage)
      history = historyFromTurns(page.turns, page.nextCursor)
    } catch (error) {
      if (canPreview()) await readHistory().catch(() => undefined)
      throw error
    }
  }
  if (state) history = { ...history, items: history.items.map((item) => {
    if (item.turnId !== state.turnId) return item
    const argumentsPreview = state.toolArguments?.[item.id]
    const progress = state.toolProgress?.[item.id]
    return argumentsPreview === undefined && progress === undefined ? item : {
      ...item, payload: { ...item.payload, ...(argumentsPreview === undefined ? {} : { argumentsPreview }), ...(progress ? { progress } : {}) },
    }
  }) }
  if (state?.turnId && state.diff) {
    history = { ...history, diffs: { [state.turnId]: state.diff } }
  }
  const id = thread.configuration?.agentProfileId
  const name = id ? await profileName(id).catch(() => id) : null
  return {
    thread,
    currentState: state,
    detail: {
      loading: true, history,
      currentPlanTurnId: state?.planTurnId ?? null,
      currentPlan: thread.plan?.content ?? null,
      todoPlan: todoPlanOf(thread.plan),
      profileName: name,
      config: thread.configuration ?? null,
      workspacePath: thread.workspacePath || null,
      effectiveWorkspacePath: thread.effectiveWorkspacePath || null,
      context: contextUsageOf(thread.contextUsage),
    },
  }
}

export function withEchoes(detail: ChatDetail, previous?: ChatDetail): ChatDetail {
  return { ...detail, history: restoreEchoes(detail.history, previous?.history.echoes ?? []) }
}

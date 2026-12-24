import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { translate, type AppLocale } from '../../shared/locales'
import { readAppServerErrorFields } from '../../shared/appServerError'
import { isHiddenThread } from '../../shared/hiddenThreads'
import { useConnectionStore } from '../stores/connectionStore'
import { useWorkspaceProjectsStore } from '../stores/workspaceProjectsStore'
import { getThreadConnection, isThreadObservationCurrent, registerThreadConnection } from '../stores/threadConnectionStore'
import { getThreadConversation } from '../stores/conversationStore'
import { useThreadStore } from '../stores/threadStore'
import { useUIStore } from '../stores/uiStore'
import { useSubAgentStore } from '../stores/subAgentStore'
import {
  clearStartupRestoredThread,
  isStartupRestoredThread,
  notifyStartupRestoreTargetCleared
} from '../stores/startupSessionRestoreState'
import { openThreadState, prepareThreadState, releaseThreadState } from '../stores/threadState'
import { isSubAgentThread } from '../utils/subAgentThreads'
import { createWarmThreads, readyWarmThread, WARM_THREAD_SWEEP_MS, type WarmThreads } from '../stores/warmThreads'
import { applyThreadHistoryHead } from '../stores/threadHistoryStore'
import { applyThreadRestoration } from '../stores/applyThreadRestoration'
import { activateParkedInteractiveRequests, parkThreadInteractiveRequests } from '../stores/threadInteractiveRequests'
import {
  applyThreadRestorationBoundary,
  beginThreadRestoration,
  finishThreadRestoration,
} from '../stores/threadRestoration'
import { readThreadHistoryHead, THREAD_OPENING_PAGE } from '../utils/threadHistory'
import { getAutoCompactDefaultVersion, refreshThreadContextUsage } from '../utils/threadContextUsage'
import { describeAppServerError } from '../utils/appServerErrorText'
import { startPendingWelcomeTurn } from '../utils/startPendingWelcomeTurn'
import {
  resolveThreadObservationTarget,
  threadObservationTargetKey,
  isSameThreadObservationTarget,
  type ThreadObservationTarget
} from '../utils/threadObservationScope'
import { wireTurnToConversationTurn, type ConversationTurn, type ThreadMode } from '../types/conversation'
import type { Thread } from '../types/thread'
import { addToast } from '../stores/toastStore'

interface Props {
  workspaceKey: string
  protocolWorkspacePath: string
  locale: AppLocale
}

export interface DirectOpenTarget {
  threadId: string
  workspaceKey: string
  connectionKey: string
  connectionId: string
}

export function useThreadRestoration(
  props: Props,
  warmThreads?: WarmThreads,
  directOpenRef?: { current: DirectOpenTarget | null }
): {
  updateWarmThread(thread: Thread): void
  updateWarmThreadMode(threadId: string, mode: ThreadMode): void
  releaseWarmThread(threadId: string): void
  prewarmThread(threadId: string, target: ThreadObservationTarget): Promise<void>
} {
  const { status, connectionId } = useConnectionStore()
  const projects = useWorkspaceProjectsStore(state => state.projects)
  const chat = useWorkspaceProjectsStore(state => state.chat)
  const { activeThreadId, activeThread } = useThreadStore()
  const latest = useRef(props)
  latest.current = props
  const [warm] = useState(() => warmThreads ?? createWarmThreads())
  const selected = useRef<{
    threadId: string
    target: ThreadObservationTarget
    ready: boolean
    thread?: Thread
  } | null>(null)
  if (selected.current && activeThread?.id === selected.current.threadId) selected.current.thread = activeThread

  const matchesDirectOpen = useCallback((
    threadId: string,
    workspaceKey: string,
    connectionKey: string | null,
    connectionId: string | null
  ): boolean => {
    const direct = directOpenRef?.current
    return direct != null
      && direct.threadId === threadId
      && direct.workspaceKey === workspaceKey
      && direct.connectionKey === connectionKey
      && direct.connectionId === connectionId
  }, [directOpenRef])

  const targetFor = useCallback((threadId: string) => {
    const connection = useConnectionStore.getState()
    const threads = useThreadStore.getState()
    const allowUnlisted = isStartupRestoredThread(threadId, latest.current.workspaceKey)
      || matchesDirectOpen(threadId, latest.current.workspaceKey, connection.connectionKey, connection.connectionId)
    const target = resolveThreadObservationTarget({
      connected: connection.status === 'connected',
      workspaceKey: latest.current.workspaceKey,
      connectionKey: connection.connectionKey,
      connectionId: connection.connectionId,
      capabilities: connection.capabilities,
      threadListWorkspaceKey: threads.threadListProjectKey,
      threadIds: threads.threadList.map(thread => thread.id)
    }, threadId, selected.current?.threadId === threadId && selected.current.ready
      ? selected.current.target : readyWarmThread(warm, threadId)?.target,
    allowUnlisted)
    const summary = threads.threadListProjectKey === latest.current.workspaceKey
      ? threads.threadList.find(thread => thread.id === threadId) : undefined
    return target ? { ...target, originChannel: summary?.originChannel ?? target.originChannel } : null
  }, [warm, matchesDirectOpen])

  const release = useCallback((threadId: string, target?: ThreadObservationTarget, unsubscribe = true) => {
    const connection = target ?? getThreadConnection(threadId)
    releaseThreadState(threadId)
    if (connection && unsubscribe) {
      void window.api.appServer.sendConnectionRequest(connection.connectionKey, 'thread/unsubscribe', { threadId },
        undefined, { connectionId: connection.connectionId, attachmentOwner: 'warm' }).catch(() => {})
    }
  }, [])

  const inFlightPrewarms = useRef(new Map<string, Promise<void>>())

  const releaseWarmThread = useCallback((threadId: string) => {
    if (selected.current?.threadId === threadId) selected.current.ready = false
    const entry = warm.take(threadId)
    if (entry) release(threadId, entry.target)
  }, [release, warm])

  const prewarmThread = useCallback((threadId: string, target: ThreadObservationTarget): Promise<void> => {
    if (useThreadStore.getState().activeThreadId === threadId || selected.current?.threadId === threadId) {
      return Promise.resolve()
    }
    if (!isThreadObservationCurrent(target)) return Promise.resolve()
    const cached = readyWarmThread(warm, threadId)
    if (cached && isSameThreadObservationTarget(cached.target, target)) return Promise.resolve()

    const key = threadObservationTargetKey(target)
    const existing = inFlightPrewarms.current.get(key)
    if (existing) return existing

    const owned = getThreadConnection(threadId)
    if (owned && !isSameThreadObservationTarget(owned, target)) releaseThreadState(threadId)
    prepareThreadState(threadId)
    registerThreadConnection(threadId, target)

    const request = window.api.appServer.sendConnectionRequest(
      target.connectionKey,
      'thread/resume',
      { threadId, initialTurnsPage: THREAD_OPENING_PAGE },
      undefined,
      {
        connectionId: target.connectionId,
        attachmentOwner: 'warm',
        onResponse: result => {
          if (useThreadStore.getState().activeThreadId === threadId || selected.current?.threadId === threadId) return
          if (!isThreadObservationCurrent(target)) {
            release(threadId, target)
            return
          }
          const thread = result.thread as unknown as Thread
          if (thread.status === 'archived' || isHiddenThread(thread)) {
            release(threadId, target)
            return
          }
          applyThreadRestoration(result, { background: true })
          for (const evicted of warm.keep({
            thread: { ...thread, turns: [] },
            target,
            viewedAt: Date.now(),
            defaultWindowVersion: getAutoCompactDefaultVersion()
          })) {
            release(evicted)
          }
        }
      }
    ).then(() => undefined, () => {
      if (useThreadStore.getState().activeThreadId !== threadId
        && selected.current?.threadId !== threadId
        && !warm.peek(threadId)) {
        releaseThreadState(threadId)
      }
    }).finally(() => {
      if (inFlightPrewarms.current.get(key) === request) inFlightPrewarms.current.delete(key)
    })

    inFlightPrewarms.current.set(key, request)
    return request
  }, [release, warm])

  useEffect(() => {
    for (const [threadId, entry] of warm.entries()) {
      if (isThreadObservationCurrent(entry.target)) continue
      warm.remove(threadId)
      release(threadId, entry.target)
    }
  }, [projects, chat, status, connectionId, release, warm])

  useEffect(() => {
    const timer = window.setInterval(() => {
      for (const threadId of warm.expired(Date.now())) releaseWarmThread(threadId)
    }, WARM_THREAD_SWEEP_MS)
    return () => window.clearInterval(timer)
  }, [releaseWarmThread])

  const target = activeThreadId ? targetFor(activeThreadId) : null
  const targetKey = target ? threadObservationTargetKey(target) : null
  useLayoutEffect(() => {
    const previous = selected.current
    const target = activeThreadId ? targetFor(activeThreadId) : null
    if (previous?.threadId === activeThreadId && isSameThreadObservationTarget(previous.target, target)) return

    finishThreadRestoration()
    if (previous && previous.threadId !== activeThreadId) {
      clearStartupRestoredThread(previous.threadId)
      if (directOpenRef?.current?.threadId === previous.threadId) directOpenRef.current = null
    }
    if (previous) {
      const oldHeader = previous.thread
      if (previous.ready && oldHeader?.id === previous.threadId && oldHeader.status !== 'archived'
        && !isHiddenThread(oldHeader) && isThreadObservationCurrent(previous.target)) {
        parkThreadInteractiveRequests(previous.threadId)
        for (const evicted of warm.keep({
          thread: oldHeader,
          target: previous.target,
          viewedAt: Date.now(),
          defaultWindowVersion: getAutoCompactDefaultVersion()
        })) {
          release(evicted)
        }
      } else {
        release(previous.threadId, previous.target, oldHeader?.status !== 'archived')
      }
    }
    selected.current = null
    if (!activeThreadId) {
      openThreadState(null)
      useThreadStore.getState().setActiveThread(null)
      return
    }
    if (!target) return
    const selection = { threadId: activeThreadId, target, ready: false }
    selected.current = selection
    const cached = readyWarmThread(warm, activeThreadId)
    const reuseCached = cached && isSameThreadObservationTarget(cached.target, target)
    if (!reuseCached) {
      const stale = warm.take(activeThreadId)
      if (stale) release(activeThreadId, stale.target)
    }
    const owned = getThreadConnection(activeThreadId)
    if (owned && !isSameThreadObservationTarget(owned, target)) releaseThreadState(activeThreadId)
    registerThreadConnection(activeThreadId, target)
    void useSubAgentStore.getState().ensureChildren(activeThreadId).catch(() => {})
    openThreadState(activeThreadId)
    if (reuseCached) {
      warm.take(activeThreadId)
      selection.ready = true
      const threads = useThreadStore.getState()
      const summary = threads.threadListProjectKey === latest.current.workspaceKey
        ? threads.threadList.find(thread => thread.id === activeThreadId) : undefined
      threads.setActiveThread({
        ...cached.thread,
        ...(summary && {
          displayName: summary.displayName, status: summary.status,
          lastActiveAt: summary.lastActiveAt, readState: summary.readState
        }),
        runtime: threads.runtimeSnapshots.get(activeThreadId) ?? cached.thread.runtime,
        goal: threads.goalSnapshots.get(activeThreadId) ?? null
      })
      activateParkedInteractiveRequests(activeThreadId)
      if (cached.thread.configuration?.autoCompactWindow == null
        && cached.defaultWindowVersion !== getAutoCompactDefaultVersion()) {
        void refreshThreadContextUsage(activeThreadId, target).catch(() => {})
      }
      return
    }
    const threadId = activeThreadId
    const gate = beginThreadRestoration(threadId)
    const isCurrent = (): boolean => selected.current === selection
      && useThreadStore.getState().activeThreadId === threadId
      && isSameThreadObservationTarget(target, targetFor(threadId))
    let authoritative = false
    const fallbackStartupRestore = (removeMissing = false): void => {
      clearStartupRestoredThread(threadId)
      finishThreadRestoration(gate, true)
      useUIStore.getState().cancelPendingWelcomeTurnForThread(threadId)
      release(threadId, target)
      if (removeMissing) useThreadStore.getState().removeThread(threadId)
      useThreadStore.getState().setActiveThreadId(null)
      notifyStartupRestoreTargetCleared()
      void window.api.settings.set({ lastSessionTarget: null }).catch(() => {})
    }
    const summary = useThreadStore.getState().threadList.find(thread => thread.id === threadId)
    if (summary && isStartupRestoredThread(threadId)
      && (summary.status === 'archived' || isHiddenThread(summary) || isSubAgentThread(summary))) {
      fallbackStartupRestore()
      return
    }
    const previewStore = getThreadConversation(threadId)!
    const previewTurns = previewStore.getState().turns
    const isDirect = matchesDirectOpen(threadId, target.workspaceKey, target.connectionKey, target.connectionId)
    const shouldPreview = summary?.status === 'archived'
      || (previewTurns.length === 0 && summary?.runtime == null)
    const preview = shouldPreview ? readThreadHistoryHead(
      (method, params) => window.api.appServer.sendConnectionRequest(target.connectionKey, method, params, undefined,
        { connectionId: target.connectionId }), threadId,
      undefined, undefined, isCurrent
    ) : null
    let appliedPreview: { wireTurnsSignature: string; appliedTurns: ConversationTurn[] } | undefined
    const showPreview = (result: Awaited<ReturnType<typeof readThreadHistoryHead>>): void => {
      if (!isCurrent() || authoritative || previewTurns.length !== 0
        || getThreadConversation(threadId) !== previewStore
        || previewStore.getState().turns !== previewTurns) return
      if (isStartupRestoredThread(threadId)
        && (result.thread.status === 'archived' || isHiddenThread(result.thread) || isSubAgentThread(result.thread))) {
        return
      }
      useThreadStore.getState().setActiveThread(result.thread)
      previewStore.getState().setTurns(
        result.thread.turns.map(turn => wireTurnToConversationTurn(turn as unknown as Record<string, unknown>))
      )
      appliedPreview = {
        wireTurnsSignature: JSON.stringify(result.thread.turns),
        appliedTurns: previewStore.getState().turns
      }
    }
    const applyArchivedPreview = (result: Awaited<ReturnType<typeof readThreadHistoryHead>>): void => {
      if (!isCurrent()) return
      showPreview(result)
      applyThreadHistoryHead(threadId, result.thread.turns, result.turnCursor)
      selection.ready = true
      finishThreadRestoration(gate)
    }

    const startWelcome = (): void => {
      const pending = useUIStore.getState().consumePendingWelcomeTurnIfMatch(threadId)
      if (!pending) return
      void startPendingWelcomeTurn({
        threadId, pending,
        workspacePath: latest.current.protocolWorkspacePath,
        translate: (key, vars) => translate(latest.current.locale, key, vars)
      })
    }
    const fail = (error: unknown): void => {
      if (!isCurrent()) return
      const missing = readAppServerErrorFields(error).rpcCode === -32010
      if (isStartupRestoredThread(threadId)) {
        fallbackStartupRestore(missing)
        return
      }
      if (directOpenRef?.current?.threadId === threadId) directOpenRef.current = null
      finishThreadRestoration(gate, true)
      useUIStore.getState().cancelPendingWelcomeTurnForThread(threadId)
      if (missing) {
        useThreadStore.getState().removeThread(threadId)
        if (isDirect) {
          release(threadId, target, false)
          useThreadStore.getState().setActiveThreadId(null)
        }
        addToast(translate(latest.current.locale, 'toast.threadNotFound'), 'warning')
      } else {
        useThreadStore.getState().setActiveThreadLoadError(threadId, describeAppServerError(latest.current.locale, error))
      }
    }
    if (summary?.status === 'archived') {
      void preview!.then(applyArchivedPreview, fail)
      return
    }
    if (preview) void preview.then(showPreview, () => {})
    void window.api.appServer.sendConnectionRequest(target.connectionKey, 'thread/resume', {
      threadId, initialTurnsPage: THREAD_OPENING_PAGE
    }, undefined, {
      connectionId: target.connectionId,
      attachmentOwner: 'warm',
      onResponse: result => {
        if (!isCurrent()) {
          if (useThreadStore.getState().activeThreadId !== threadId
            && isThreadObservationCurrent(target)) {
            startWelcome()
            release(threadId, target)
          }
          return
        }
        authoritative = true
        if (directOpenRef?.current?.threadId === threadId) directOpenRef.current = null
        const restoredThread = result.thread as unknown as Thread
        if (isStartupRestoredThread(threadId)) {
          if (restoredThread.status === 'archived' || isHiddenThread(restoredThread) || isSubAgentThread(restoredThread)) {
            fallbackStartupRestore()
            return
          }
          clearStartupRestoredThread(threadId)
        }
        applyThreadRestorationBoundary(gate, () => {
          applyThreadRestoration(result, { reusedPreview: appliedPreview })
          selection.ready = true
        })
        finishThreadRestoration(gate)
        activateParkedInteractiveRequests(threadId)
        void useSubAgentStore.getState().ensureChildren(threadId).catch(() => {})
        startWelcome()
      }
    }).catch(error => {
      if (preview && !isStartupRestoredThread(threadId) && readAppServerErrorFields(error).rpcCode !== -32010) {
        void preview.then(result => {
          if (result.thread.status === 'archived') {
            applyArchivedPreview(result)
            return
          }
          fail(error)
        }, () => fail(error))
        return
      }
      fail(error)
    })
  }, [activeThreadId, targetKey, status, connectionId, targetFor, release, warm, matchesDirectOpen, directOpenRef])

  return {
    updateWarmThread: useCallback((thread: Thread) => warm.updateThread(thread), [warm]),
    updateWarmThreadMode: useCallback((threadId: string, mode: ThreadMode) => {
      const entry = warm.peek(threadId)
      if (entry) warm.updateThread({ ...entry.thread, configuration: { ...entry.thread.configuration, mode } })
    }, [warm]),
    releaseWarmThread,
    prewarmThread
  }
}

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { translate, type AppLocale } from '../../shared/locales'
import { readAppServerErrorFields } from '../../shared/appServerError'
import { isHiddenThread } from '../../shared/hiddenThreads'
import { isRemoteProjectKey } from '../../shared/workspaceProjectKey'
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
  discardStagedThreadNotifications,
  finishThreadRestoration,
  useThreadRestorationStore,
} from '../stores/threadRestoration'
import {
  createRemoteThreadReadAhead,
  type RemoteThreadReadAheadEntry
} from '../stores/remoteThreadReadAhead'
import { listThreadTurns, readThreadHistoryHead, THREAD_OPENING_PAGE } from '../utils/threadHistory'
import { getAutoCompactDefaultVersion, refreshThreadContextUsage } from '../utils/threadContextUsage'
import { describeAppServerError } from '../utils/appServerErrorText'
import { startPendingWelcomeTurn } from '../utils/startPendingWelcomeTurn'
import {
  resolveThreadObservationTarget,
  threadObservationTargetKey,
  isSameThreadObservationTarget,
  type ThreadObservationTarget
} from '../utils/threadObservationScope'
import { wireTurnToConversationTurn, type ThreadMode } from '../types/conversation'
import type { Thread, Turn } from '../types/thread'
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

const MAX_RESUME_TIMEOUT_RETRIES = 2
const RESUME_TIMEOUT_RETRY_BASE_MS = 750

function isResumeTimeoutError(error: unknown): boolean {
  if (error == null || typeof error !== 'object') return false
  const candidate = error as { name?: unknown; message?: unknown }
  if (candidate.name === 'TimeoutError' || candidate.name === 'RequestTimeoutError') return true
  return typeof candidate.message === 'string' && /\btimed out\b/i.test(candidate.message)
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
  const { status, connectionKey, connectionId } = useConnectionStore()
  const projects = useWorkspaceProjectsStore(state => state.projects)
  const chat = useWorkspaceProjectsStore(state => state.chat)
  const { activeThreadId, activeThread, threadList, threadListProjectKey } = useThreadStore()
  const restoringThreadId = useThreadRestorationStore(state => state.restoringThreadId)
  const latest = useRef(props)
  latest.current = props
  const [warm] = useState(() => warmThreads ?? createWarmThreads())
  const [readAhead] = useState(() => createRemoteThreadReadAhead({
    getState: () => {
      const connection = useConnectionStore.getState()
      const threads = useThreadStore.getState()
      return {
        connected: connection.status === 'connected',
        workspaceKey: latest.current.workspaceKey,
        connectionKey: connection.connectionKey,
        connectionId: connection.connectionId,
        capabilities: connection.capabilities,
        threadListWorkspaceKey: threads.threadListProjectKey,
        threadList: threads.threadList,
        activeThreadId: threads.activeThreadId,
        restoringThreadId: useThreadRestorationStore.getState().restoringThreadId,
        isWarm: (id, candidateTarget) => {
          const entry = readyWarmThread(warm, id)
          return Boolean(entry && isSameThreadObservationTarget(entry.target, candidateTarget))
        },
        isLive: (id) => threads.runningTurnThreadIds.has(id)
          || threads.runtimeSnapshots.get(id)?.running === true
      }
    },
    isTargetCurrent: isThreadObservationCurrent,
    readTurns: (candidateTarget, id) => listThreadTurns(
      (method, params) => window.api.appServer.sendConnectionRequest(
        candidateTarget.connectionKey, method, params, undefined, { connectionId: candidateTarget.connectionId }
      ),
      id,
      null,
      'descending',
      THREAD_OPENING_PAGE.limit,
      'summary'
    ),
  }))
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
  const resumeRetryTimer = useRef<number | null>(null)
  const clearResumeRetryTimer = useCallback((): void => {
    if (resumeRetryTimer.current !== null) {
      window.clearTimeout(resumeRetryTimer.current)
      resumeRetryTimer.current = null
    }
  }, [])
  useEffect(() => clearResumeRetryTimer, [clearResumeRetryTimer])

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

  useEffect(() => () => readAhead.dispose(), [readAhead])

  useEffect(() => {
    for (const [threadId, entry] of warm.entries()) {
      if (isThreadObservationCurrent(entry.target)) continue
      warm.remove(threadId)
      release(threadId, entry.target)
    }
    readAhead.prune()
  }, [projects, chat, status, connectionId, release, warm, readAhead])

  useEffect(() => {
    readAhead.schedule()
  }, [readAhead, status, connectionKey, connectionId, props.workspaceKey, activeThreadId, restoringThreadId, threadList, threadListProjectKey, projects, chat])

  useEffect(() => {
    const timer = window.setInterval(() => {
      for (const threadId of warm.expired(Date.now())) releaseWarmThread(threadId)
    }, WARM_THREAD_SWEEP_MS)
    return () => window.clearInterval(timer)
  }, [releaseWarmThread])

  const target = activeThreadId ? targetFor(activeThreadId) : null
  const targetKey = target ? threadObservationTargetKey(target) : null
  useLayoutEffect(() => {
    const currentThreadId = useThreadStore.getState().activeThreadId
    const previous = selected.current
    const target = currentThreadId ? targetFor(currentThreadId) : null
    if (previous?.threadId === currentThreadId && isSameThreadObservationTarget(previous.target, target)) return

    clearResumeRetryTimer()
    finishThreadRestoration()
    if (previous && previous.threadId !== currentThreadId) {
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
    if (!currentThreadId) {
      openThreadState(null)
      useThreadStore.getState().setActiveThread(null)
      return
    }
    if (!target) return
    const selection = { threadId: currentThreadId, target, ready: false }
    selected.current = selection
    const cached = readyWarmThread(warm, currentThreadId)
    const reuseCached = cached && isSameThreadObservationTarget(cached.target, target)
    if (!reuseCached) {
      const stale = warm.take(currentThreadId)
      if (stale) release(currentThreadId, stale.target)
    }
    const owned = getThreadConnection(currentThreadId)
    if (owned && !isSameThreadObservationTarget(owned, target)) releaseThreadState(currentThreadId)
    registerThreadConnection(currentThreadId, target)
    openThreadState(currentThreadId)
    if (reuseCached) {
      warm.take(currentThreadId)
      selection.ready = true
      const threads = useThreadStore.getState()
      const summary = threads.threadListProjectKey === latest.current.workspaceKey
        ? threads.threadList.find(thread => thread.id === currentThreadId) : undefined
      threads.setActiveThread({
        ...cached.thread,
        ...(summary && {
          displayName: summary.displayName, status: summary.status,
          lastActiveAt: summary.lastActiveAt, readState: summary.readState
        }),
        runtime: threads.runtimeSnapshots.get(currentThreadId) ?? cached.thread.runtime,
        goal: threads.goalSnapshots.get(currentThreadId) ?? null
      })
      activateParkedInteractiveRequests(currentThreadId)
      void useSubAgentStore.getState().ensureChildren(currentThreadId).catch(() => {})
      if (cached.thread.configuration?.autoCompactWindow == null
        && cached.defaultWindowVersion !== getAutoCompactDefaultVersion()) {
        void refreshThreadContextUsage(currentThreadId, target).catch(() => {})
      }
      return
    }
    const threadId = currentThreadId
    const gate = beginThreadRestoration(threadId)
    const isCurrent = (): boolean => selected.current === selection
      && useThreadStore.getState().activeThreadId === threadId
      && isSameThreadObservationTarget(target, targetFor(threadId))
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
    let previewOnlyTurns = previewTurns
    const isDirect = matchesDirectOpen(threadId, target.workspaceKey, target.connectionKey, target.connectionId)
    const readPreview = () => readThreadHistoryHead(
      (method, params) => window.api.appServer.sendConnectionRequest(target.connectionKey, method, params, undefined,
        { connectionId: target.connectionId }), threadId,
      undefined, undefined, isCurrent
    )
    const canPreview = (): boolean => isCurrent() && previewTurns.length === 0
      && getThreadConversation(threadId) === previewStore
      && previewStore.getState().turns === previewOnlyTurns
    const markReady = (): void => {
      selection.ready = true
      if (useThreadStore.getState().activeThreadLoadError?.threadId === threadId) {
        useThreadStore.setState({ activeThreadLoadError: null })
      }
    }
    const applyPreviewTurns = (turns: RemoteThreadReadAheadEntry['turns'], turnCursor: string | null): void => {
      previewStore.getState().setTurns(
        turns.map(turn => wireTurnToConversationTurn(turn as unknown as Record<string, unknown>))
      )
      applyThreadHistoryHead(threadId, turns, turnCursor)
      previewOnlyTurns = previewStore.getState().turns
    }
    const applyReadAheadPreview = (entry: RemoteThreadReadAheadEntry): void => {
      if (!canPreview() || entry.turns.length === 0) return
      applyPreviewTurns(entry.turns, entry.turnCursor)
    }
    const showPreview = (result: Awaited<ReturnType<typeof readPreview>>): void => {
      if (!canPreview()) return
      useThreadStore.getState().setActiveThread(result.thread)
      applyPreviewTurns(result.thread.turns, result.turnCursor)
    }
    const applyArchivedPreview = (result: Awaited<ReturnType<typeof readPreview>>): void => {
      if (!isCurrent()) return
      if (canPreview()) {
        showPreview(result)
      } else {
        useThreadStore.getState().setActiveThread(result.thread)
      }
      markReady()
      finishThreadRestoration(gate)
      void useSubAgentStore.getState().ensureChildren(threadId).catch(() => {})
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
      if (missing && directOpenRef?.current?.threadId === threadId) directOpenRef.current = null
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
      void readPreview().then(applyArchivedPreview, fail)
      return
    }
    type PreviewPage = { turns: Turn[]; turnCursor: string | null; itemsRevision: string | null }
    let settled = false
    let previewState: { status: 'none' | 'pending' | 'failed' } | { status: 'ready'; page: PreviewPage } = { status: 'none' }
    let pendingResumeBoundary: { result: Parameters<typeof applyThreadRestoration>[0]; revision: string } | null = null

    const finalizeRestoration = (
      result: Parameters<typeof applyThreadRestoration>[0],
      reusedTurnsPage?: { turns: Turn[]; nextCursor: string | null },
      deliverPostBoundaryNotifications = false
    ): void => {
      settled = true
      clearResumeRetryTimer()
      if (directOpenRef?.current?.threadId === threadId) directOpenRef.current = null
      const restoredThread = result.thread as unknown as Thread
      if (isStartupRestoredThread(threadId)) {
        if (restoredThread.status === 'archived' || isHiddenThread(restoredThread) || isSubAgentThread(restoredThread)) {
          fallbackStartupRestore()
          return
        }
        clearStartupRestoredThread(threadId)
      }
      if (deliverPostBoundaryNotifications) {
        applyThreadRestoration(result, { reusedTurnsPage })
        markReady()
        finishThreadRestoration(gate, true)
      } else {
        applyThreadRestorationBoundary(gate, () => {
          applyThreadRestoration(result, { reusedTurnsPage })
          markReady()
        })
        finishThreadRestoration(gate)
      }
      activateParkedInteractiveRequests(threadId)
      void useSubAgentStore.getState().ensureChildren(threadId).catch(() => {})
      startWelcome()
    }

    const threadStateSnapshot = useThreadStore.getState()
    const runtimeHint = threadStateSnapshot.runtimeSnapshots.get(threadId)
    const isKnownLive = threadStateSnapshot.runningTurnThreadIds.has(threadId)
      || runtimeHint?.running === true
      || runtimeHint?.waitingOnApproval === true
      || runtimeHint?.waitingOnInput === true
    const useConcurrentPreview = isRemoteProjectKey(target.connectionKey)
      && useUIStore.getState().pendingWelcomeTurn?.threadId !== threadId
      && !isStartupRestoredThread(threadId)
      && !isKnownLive

    const onPreviewSettled = (page: PreviewPage | null): void => {
      if (settled || !isCurrent()) return
      if (page) {
        previewState = { status: 'ready', page }
        if (page.turns.length > 0 && canPreview()) {
          applyPreviewTurns(page.turns, page.turnCursor)
        }
      } else {
        previewState = { status: 'failed' }
      }
      if (!pendingResumeBoundary) return
      const boundary = pendingResumeBoundary
      pendingResumeBoundary = null
      if (page && page.itemsRevision != null && page.itemsRevision === boundary.revision) {
        finalizeRestoration(boundary.result, { turns: page.turns, nextCursor: page.turnCursor }, true)
      } else {
        requestResume(0, false)
      }
    }

    if (!isStartupRestoredThread(threadId)) {
      const cachedPreview = readAhead.take(target)
      if (cachedPreview) {
        previewState = {
          status: 'ready',
          page: { turns: cachedPreview.turns, turnCursor: cachedPreview.turnCursor, itemsRevision: cachedPreview.itemsRevision }
        }
        applyReadAheadPreview(cachedPreview)
      } else {
        const inFlightPreview = readAhead.peekInFlight(target)
        if (inFlightPreview) {
          previewState = { status: 'pending' }
          void inFlightPreview.then(entry => {
            onPreviewSettled(entry
              ? { turns: entry.turns, turnCursor: entry.turnCursor, itemsRevision: entry.itemsRevision }
              : null)
          }, () => onPreviewSettled(null))
        } else if (useConcurrentPreview) {
          previewState = { status: 'pending' }
          void listThreadTurns(
            (method, params) => window.api.appServer.sendConnectionRequest(
              target.connectionKey, method, params, undefined, { connectionId: target.connectionId }
            ),
            threadId,
            null,
            'descending',
            THREAD_OPENING_PAGE.limit,
            'summary'
          ).then(listing => {
            onPreviewSettled({
              turns: [...listing.turns].reverse(),
              turnCursor: listing.nextCursor,
              itemsRevision: listing.itemsRevision
            })
          }, () => onPreviewSettled(null))
        }
      }
    }

    const requestResume = (attempt: number, excludeTurns: boolean): void => {
      void window.api.appServer.sendConnectionRequest(target.connectionKey, 'thread/resume', excludeTurns
        ? { threadId, excludeTurns: true }
        : { threadId, initialTurnsPage: THREAD_OPENING_PAGE }
      , undefined, {
        connectionId: target.connectionId,
        attachmentOwner: 'warm',
        onResponse: result => {
          if (settled || !isCurrent()) {
            if (useThreadStore.getState().activeThreadId !== threadId
              && isThreadObservationCurrent(target)) {
              startWelcome()
              release(threadId, target)
            }
            return
          }
          if (!excludeTurns) {
            finalizeRestoration(result)
            return
          }
          const resumeRevision = result.itemsRevision ?? null
          if (previewState.status === 'ready'
            && resumeRevision !== null
            && previewState.page.itemsRevision === resumeRevision) {
            finalizeRestoration(result, { turns: previewState.page.turns, nextCursor: previewState.page.turnCursor })
            return
          }
          if (previewState.status === 'pending' && resumeRevision !== null) {
            discardStagedThreadNotifications(gate)
            pendingResumeBoundary = { result, revision: resumeRevision }
            return
          }
          requestResume(0, false)
        }
      }).catch(error => {
        if (settled || !isCurrent()) return
        if (isRemoteProjectKey(target.connectionKey) && isResumeTimeoutError(error) && attempt < MAX_RESUME_TIMEOUT_RETRIES) {
          if (previewState.status === 'none' && previewOnlyTurns === previewTurns && canPreview() && !isStartupRestoredThread(threadId)) {
            void readPreview().then(result => {
              if (settled || !isCurrent()) return
              if (result.thread.status === 'archived') {
                settled = true
                clearResumeRetryTimer()
                applyArchivedPreview(result)
                return
              }
              showPreview(result)
            }, () => undefined)
          }
          clearResumeRetryTimer()
          const delayMs = RESUME_TIMEOUT_RETRY_BASE_MS * (2 ** attempt)
          resumeRetryTimer.current = window.setTimeout(() => {
            resumeRetryTimer.current = null
            if (!settled && isCurrent()) requestResume(attempt + 1, excludeTurns && previewState.status !== 'failed')
          }, delayMs)
          return
        }
        settled = true
        clearResumeRetryTimer()
        if (!canPreview() || isStartupRestoredThread(threadId) || readAppServerErrorFields(error).rpcCode === -32010) {
          fail(error)
          return
        }
        void readPreview().then(result => {
          if (result.thread.status === 'archived') {
            applyArchivedPreview(result)
            return
          }
          showPreview(result)
          fail(error)
        }, () => fail(error))
      })
    }
    requestResume(0, useConcurrentPreview && previewState.status !== 'none')
  }, [activeThreadId, targetKey, status, connectionId, targetFor, release, warm, readAhead, matchesDirectOpen, directOpenRef, clearResumeRetryTimer])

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

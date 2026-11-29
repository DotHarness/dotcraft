import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createElement } from 'react'
import { ArrowRight, FileText, MessageSquareWarning, RotateCcw, Stethoscope } from 'lucide-react'
import { useT } from '../../contexts/LocaleContext'
import { useConversationStore } from '../../stores/conversationStore'
import { usePluginStore } from '../../stores/pluginStore'
import { useThreadStore } from '../../stores/threadStore'
import { useUIStore } from '../../stores/uiStore'
import { addToast } from '../../stores/toastStore'
import { reissueFailedTurn, startTurnWithOptimisticUI } from '../../utils/startTurn'
import { hasRunningBackgroundWork } from '../../utils/threadBackgroundWork'
import { hasTurnResponseContent } from '../../utils/turnPresentation'
import type { ContextMenuItem } from '../ui/ContextMenu'
import type { ComposerMascotInteraction } from './ComposerShell'
import type { InputPart } from '../../types/conversation'
import type { ThreadSummary } from '../../types/thread'
import { useFeatureGuideStore } from '../../stores/featureGuideStore'
import { FindOutWhyFeatureGuide } from '../featureGuides/guides'

const DOTCRAFT_PLUGIN_ID = 'dotcraft'
const SUCCESS_MS = 3200
const STOPPED_MS = 2400
const LONG_TURN_MS = 120_000
const failedThreadsThisSession = new Set<string>()

type LocalBubble =
  | { kind: 'error'; turnId: string }
  | { kind: 'guide'; turnId: string }
  | { kind: 'success'; turnId: string; long: boolean }
  | { kind: 'stopped'; turnId: string }
  | { kind: 'approval' }
  | { kind: 'confirmInstall'; skill: string; context: string }
  | { kind: 'busy' }
  | null

interface UseComposerMascotArgs {
  threadId: string
  workspacePath: string
}

export function useComposerMascot({
  threadId,
  workspacePath
}: UseComposerMascotArgs): ComposerMascotInteraction | undefined {
  const t = useT()
  const turns = useConversationStore((s) => s.turns)
  const turnDiffs = useConversationStore((s) => s.turnDiffs)
  const turnStatus = useConversationStore((s) => s.turnStatus)
  const pendingApproval = useConversationStore((s) => s.pendingApproval)

  const lastTurn = turns.length > 0 ? turns[turns.length - 1] : undefined
  const lastTurnId = lastTurn?.id
  const lastTurnStatus = lastTurn?.status
  const lastTurnError = lastTurn?.error
  const lastTurnLong = lastTurn?.completedAt != null && Date.parse(lastTurn.completedAt) - Date.parse(lastTurn.startedAt) >= LONG_TURN_MS
  const lastTurnHasContent = lastTurn != null && hasTurnResponseContent(lastTurn, (turnDiffs.get(lastTurn.id)?.files.length ?? 0) > 0)
  const approvalItemId = pendingApproval?.itemId ?? null
  const isFailed = lastTurnStatus === 'failed'

  const [local, setLocal] = useState<LocalBubble>(null)
  const handledRef = useRef<string | null>(null)
  const dismissedApprovalRef = useRef<string | null>(null)
  const prevStatusRef = useRef<string | null>(null)
  const prevThreadRef = useRef<string | null>(null)
  const retriedRef = useRef(false)
  const guideActive = useFeatureGuideStore((s) => s.active === 'findOutWhy')

  useEffect(() => {
    const prevStatus = prevStatusRef.current
    const prevThread = prevThreadRef.current
    prevStatusRef.current = turnStatus
    prevThreadRef.current = threadId
    const threadChanged = prevThread !== threadId
    const wasActive =
      prevStatus === 'running' || prevStatus === 'waitingApproval' || prevStatus === 'waitingInput'

    if (local?.kind === 'confirmInstall' || local?.kind === 'busy') return

    // Switching into (or first mounting) a thread must never auto-pop a stale outcome,
    // so its loaded last turn counts as already-seen; a pending approval still surfaces.
    if (threadChanged) {
      retriedRef.current = false
      if (lastTurnId) handledRef.current = `${lastTurnId}:${lastTurnStatus}`
      dismissedApprovalRef.current = null
      setLocal(turnStatus === 'waitingApproval' && approvalItemId ? { kind: 'approval' } : null)
      return
    }

    if (turnStatus === 'waitingApproval') {
      if (!approvalItemId) {
        setLocal((prev) => (prev?.kind === 'approval' ? null : prev))
        return
      }
      if (dismissedApprovalRef.current === approvalItemId) return
      setLocal((prev) => (prev?.kind === 'approval' ? prev : { kind: 'approval' }))
      return
    }

    dismissedApprovalRef.current = null

    if (turnStatus === 'running') {
      setLocal((prev) =>
        prev && (prev.kind === 'error' || prev.kind === 'guide' || prev.kind === 'success' || prev.kind === 'stopped' || prev.kind === 'approval') ? null : prev
      )
      return
    }

    if (wasActive && lastTurnId && (lastTurnStatus === 'failed' || lastTurnStatus === 'completed' || lastTurnStatus === 'cancelled')) {
      const key = `${lastTurnId}:${lastTurnStatus}`
      if (handledRef.current !== key) {
        handledRef.current = key
        if (lastTurnStatus === 'failed') {
          const friction = retriedRef.current || [...failedThreadsThisSession].some((id) => id !== threadId)
          retriedRef.current = false
          failedThreadsThisSession.add(threadId)
          const guide = friction && useFeatureGuideStore.getState().request('findOutWhy')
          setLocal({ kind: guide ? 'guide' : 'error', turnId: lastTurnId })
        }
        else if (lastTurnStatus === 'cancelled') setLocal({ kind: 'stopped', turnId: lastTurnId })
        else if (lastTurnHasContent && !hasRunningBackgroundWork(threadId)) setLocal({ kind: 'success', turnId: lastTurnId, long: lastTurnLong })
      }
    }
  }, [turnStatus, lastTurnId, lastTurnStatus, lastTurnHasContent, lastTurnLong, approvalItemId, local?.kind, threadId])

  useEffect(() => {
    if (local?.kind !== 'success' && local?.kind !== 'stopped') return
    const kind = local.kind
    const timer = setTimeout(() => {
      setLocal((prev) => (prev?.kind === kind ? null : prev))
    }, kind === 'success' ? SUCCESS_MS : STOPPED_MS)
    return () => clearTimeout(timer)
  }, [local])

  const dismiss = useCallback(() => {
    setLocal((prev) => {
      if (prev?.kind === 'approval' && approvalItemId) dismissedApprovalRef.current = approvalItemId
      return null
    })
  }, [approvalItemId])

  const diagnoseContext = useCallback(
    () => t('mascot.prompt.diagnose', { error: (lastTurnError ?? '').slice(0, 600) }),
    [lastTurnError, t]
  )
  const reportContext = useCallback(
    () => t('mascot.prompt.report', { threadId, error: (lastTurnError ?? '').slice(0, 600) }),
    [lastTurnError, t, threadId]
  )

  const startDoctorThread = useCallback(
    async (skill: string, context: string): Promise<void> => {
      setLocal({ kind: 'busy' })
      try {
        const store = usePluginStore.getState()
        if (store.plugins.length === 0) {
          try {
            await store.fetchPlugins()
          } catch {}
        }
        const installed = usePluginStore.getState().plugins.some((p) => p.id === DOTCRAFT_PLUGIN_ID && p.installed)
        if (!installed) {
          await usePluginStore.getState().installPlugin(DOTCRAFT_PLUGIN_ID)
        }

        const res = (await window.api.appServer.sendRequest('thread/start', {
          identity: {
            channelName: 'dotcraft-desktop',
            userId: 'local',
            channelContext: `workspace:${workspacePath}`,
            workspacePath
          },
          historyMode: 'server',
          config: { mode: 'agent' }
        }, undefined, { attachmentOwner: 'warm' })) as unknown as { thread: ThreadSummary }

        const inputParts: InputPart[] = [
          { type: 'skillRef', name: skill },
          { type: 'text', text: context }
        ]
        useThreadStore.getState().addThread(res.thread)
        useUIStore.getState().setPendingWelcomeTurn({
          threadId: res.thread.id,
          text: context,
          inputParts
        })
        useThreadStore.getState().setActiveThreadId(res.thread.id)
        useUIStore.getState().setActiveMainView('conversation')
        setLocal(null)
      } catch (err) {
        console.error('mascot doctor thread failed:', err)
        addToast(t('mascot.toast.startFailed', { error: err instanceof Error ? err.message : String(err) }), 'error')
        setLocal(null)
      }
    },
    [t, workspacePath]
  )

  const runDoctor = useCallback(
    async (skill: string, context: string): Promise<void> => {
      if (skill === 'dotcraft-error-diagnosis') useFeatureGuideStore.getState().settle('findOutWhy')
      const store = usePluginStore.getState()
      if (store.plugins.length === 0) {
        try {
          await store.fetchPlugins()
        } catch {}
      }
      const installed = usePluginStore.getState().plugins.some((p) => p.id === DOTCRAFT_PLUGIN_ID && p.installed)
      if (installed) {
        void startDoctorThread(skill, context)
      } else {
        setLocal({ kind: 'confirmInstall', skill, context })
      }
    },
    [startDoctorThread]
  )

  useEffect(() => {
    if (local?.kind === 'guide' && !guideActive) setLocal(null)
  }, [guideActive, local?.kind])

  const retry = useCallback(async (): Promise<void> => {
    setLocal(null)
    retriedRef.current = true
    try {
      await reissueFailedTurn({ threadId, workspacePath })
    } catch (err) {
      console.error('mascot retry failed:', err)
    }
  }, [threadId, workspacePath])

  const submitToCurrent = useCallback(
    async (text: string): Promise<void> => {
      setLocal(null)
      await startTurnWithOptimisticUI({
        threadId,
        workspacePath,
        text,
        fallbackThreadName: text,
        renameThreadFromText: false
      })
    },
    [threadId, workspacePath]
  )

  return useMemo<ComposerMascotInteraction | undefined>(() => {
    const menuItems: ContextMenuItem[] = isFailed
      ? [
          {
            label: t('mascot.menu.diagnose'),
            icon: createElement(Stethoscope, { size: 14 }),
            onClick: () => void runDoctor('dotcraft-error-diagnosis', diagnoseContext())
          },
          {
            label: t('mascot.menu.report'),
            icon: createElement(MessageSquareWarning, { size: 14 }),
            onClick: () => void runDoctor('dotcraft-report-issue', reportContext())
          },
          {
            label: t('mascot.menu.retry'),
            icon: createElement(RotateCcw, { size: 14 }),
            onClick: () => void retry()
          }
        ]
      : turnStatus === 'idle'
        ? [
            {
              label: t('mascot.menu.continue'),
              title: t('mascot.tip.continue'),
              icon: createElement(ArrowRight, { size: 14 }),
              onClick: () => void submitToCurrent(t('mascot.prompt.continue'))
            },
            {
              label: t('mascot.menu.summarize'),
              title: t('mascot.tip.summarize'),
              icon: createElement(FileText, { size: 14 }),
              onClick: () => void submitToCurrent(t('mascot.prompt.summarize'))
            },
            {
              label: t('mascot.menu.reportShort'),
              title: t('mascot.tip.report'),
              icon: createElement(MessageSquareWarning, { size: 14 }),
              onClick: () => void runDoctor('dotcraft-report-issue', t('mascot.prompt.reportGeneric', { threadId }))
            }
          ]
        : []

    let expression: ComposerMascotInteraction['expression']
    let light: ComposerMascotInteraction['light']
    let bubble: ComposerMascotInteraction['bubble'] = null
    let guide: ComposerMascotInteraction['guide']
    let reaction: ComposerMascotInteraction['reaction']

    switch (local?.kind) {
      case 'guide':
        expression = 'operator'
        light = 'error'
        guide = createElement(FindOutWhyFeatureGuide, {
          onLookIntoIt: () => void runDoctor('dotcraft-error-diagnosis', diagnoseContext())
        })
        break
      case 'error':
        expression = 'operator'
        light = 'error'
        bubble = {
          tone: 'error',
          title: t('mascot.error.title'),
          body: t('mascot.error.body'),
          actions: [
            { label: t('mascot.action.diagnose'), primary: true, onClick: () => void runDoctor('dotcraft-error-diagnosis', diagnoseContext()) },
            { label: t('mascot.action.report'), onClick: () => void runDoctor('dotcraft-report-issue', reportContext()) },
            { label: t('mascot.action.notNow'), onClick: dismiss }
          ]
        }
        break
      case 'success':
        expression = 'happy'
        light = 'success'
        if (local.long) reaction = { clip: 'celebrate', key: local.turnId }
        break
      case 'stopped':
        reaction = { clip: 'shrug', key: local.turnId }
        break
      case 'approval':
        expression = 'operator'
        bubble = {
          tone: 'warning',
          title: t('mascot.approval.title'),
          body: pendingApproval?.reason?.trim() || t('mascot.approval.body'),
          actions: [{ label: t('mascot.action.gotIt'), onClick: dismiss }]
        }
        break
      case 'confirmInstall':
        expression = 'operator'
        bubble = {
          tone: 'info',
          title: t('mascot.install.title'),
          body: t('mascot.install.body'),
          actions: [
            { label: t('mascot.install.confirm'), primary: true, onClick: () => void startDoctorThread(local.skill, local.context) },
            { label: t('mascot.action.cancel'), onClick: () => setLocal(null) }
          ]
        }
        break
      case 'busy':
        expression = 'operator'
        bubble = { tone: 'info', title: t('mascot.busy.title') }
        break
      default:
        if (turnStatus === 'running' || turnStatus === 'waitingApproval') expression = 'operator'
        break
    }

    if (!bubble && !guide && !reaction && menuItems.length === 0 && expression === undefined && (light === undefined || light === 'default')) {
      return undefined
    }

    return {
      expression,
      light,
      bubble,
      guide,
      reaction,
      menuItems
    }
  }, [
    isFailed,
    local,
    turnStatus,
    pendingApproval?.reason,
    t,
    runDoctor,
    retry,
    submitToCurrent,
    startDoctorThread,
    diagnoseContext,
    reportContext,
    dismiss
  ])
}

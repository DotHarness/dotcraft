import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties
} from 'react'
import type { DesktopPluginComposerSurfaceContext } from '@dotcraft/plugin'
import { useT } from '../../contexts/LocaleContext'
import { useUIStore } from '../../stores/uiStore'
import { useThreadStore } from '../../stores/threadStore'
import { getThreadConversation, useConversationStore } from '../../stores/conversationStore'
import { confirmThreadMode, requestThreadModeChange } from '../../stores/threadModeSynchronization'
import { addToast } from '../../stores/toastStore'
import { startTurnWithOptimisticUI } from '../../utils/startTurn'
import { rememberPlanApprovalInput } from '../../utils/planApprovalInput'
import { emptyComposerDraftSnapshot, mergeRestoredComposerDraft } from '../../utils/composerSubmission'
import { ComposerShell, DECISION_MASCOT } from './ComposerShell'
import { ConversationColumn } from './ConversationColumn'
import { useComposerProvider } from './useComposerProvider'
import { DesktopPluginSurface } from '../desktopPlugins/DesktopPluginSurface'
import {
  ComposerStatusContent,
  ComposerToolbarLeadingSlots,
  ComposerToolbarTrailingSlots
} from './ComposerSurfaceSlots'
import { ComposerChoiceRow } from './ComposerChoiceRow'
import { ComposerChoiceInputRow, finishAnswerDictation, useAnswerDictationProcessing, useAnswerVoiceScope } from './ComposerChoiceInputRow'
import { inSameSideChat } from '../sideChat/sideChatScope'
import {
  DecisionDismissButton,
  DecisionSubmitButton,
  decisionComposerBodyStyle,
  decisionComposerChoiceListStyle,
  decisionComposerFooterActionsStyle,
  decisionComposerTitleStyle,
  isActivatableTarget
} from './DecisionComposerChrome'
import type { RichInputAreaHandle } from './RichInputArea'
import { ACTION_SHORTCUTS } from '../ui/shortcutKeys'
import {
  DEFAULT_COMPOSER_MASCOT_EFFECT_STATE,
  type ComposerMascotEffectState
} from './composerMascotEffectState'

interface PlanApprovalComposerProps {
  threadId: string
  workspacePath: string
  turnId: string
  mascotEffectState?: ComposerMascotEffectState
  desktopPluginSurfaceContext?: DesktopPluginComposerSurfaceContext
}

export function PlanApprovalComposer({
  threadId,
  workspacePath,
  turnId,
  mascotEffectState = DEFAULT_COMPOSER_MASCOT_EFFECT_STATE,
  desktopPluginSurfaceContext
}: PlanApprovalComposerProps): JSX.Element {
  const t = useT()
  const [editorFocused, setEditorFocused] = useState(false)
  const [, setContentRevision] = useState(0)
  const [selectedIndex, setSelectedIndex] = useState(0)
  const rootRef = useRef<HTMLDivElement>(null)
  const richRef = useRef<RichInputAreaHandle>(null)
  const voiceScope = useAnswerVoiceScope()
  const sendInFlightRef = useRef(false)
  const dismissPlanApproval = useUIStore((s) => s.dismissPlanApproval)

  const text = richRef.current?.getText() ?? ''
  const trimmed = text.trim()
  const submitAsNo = trimmed.length > 0

  const handleAcceptPlan = useCallback(async (): Promise<void> => {
    if (sendInFlightRef.current
      || useThreadStore.getState().activeThreadId !== threadId
      || useConversationStore.getState().threadMode !== 'plan'
      || useConversationStore.getState().turnStatus !== 'idle') return
    sendInFlightRef.current = true
    try {
      const clientUserMessageId = crypto.randomUUID()
      rememberPlanApprovalInput(threadId, clientUserMessageId)
      await startTurnWithOptimisticUI({
        clientUserMessageId,
        threadId,
        workspacePath,
        text: 'Implement the plan.',
        fallbackThreadName: t('toast.imageMessage'),
        fileFallbackThreadName: t('toast.fileReferenceMessage'),
        attachmentFallbackThreadName: t('toast.attachmentMessage'),
        renameThreadFromText: false,
        mode: 'agent',
        throwOnStartError: true
      })
      const threads = useThreadStore.getState()
      if (threads.activeThread?.id === threadId) {
        threads.setActiveThread({
          ...threads.activeThread,
          configuration: { ...threads.activeThread.configuration, mode: 'agent' }
        })
      }
      getThreadConversation(threadId)?.getState().setThreadMode('agent')
      confirmThreadMode(threadId, 'agent')
      if (threads.activeThreadId === threadId) dismissPlanApproval(turnId)
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      sendInFlightRef.current = false
    }
  }, [dismissPlanApproval, t, threadId, turnId, workspacePath])

  const handleDismissPlan = useCallback(async (): Promise<void> => {
    if (sendInFlightRef.current || useThreadStore.getState().activeThreadId !== threadId) return
    sendInFlightRef.current = true
    try {
      const agentModeConfirmed = await requestThreadModeChange(threadId, 'agent')
      if (agentModeConfirmed && useThreadStore.getState().activeThreadId === threadId) dismissPlanApproval(turnId)
    } catch (err) {
      addToast(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      sendInFlightRef.current = false
    }
  }, [dismissPlanApproval, threadId, turnId])

  const handleSubmit = useCallback(async (): Promise<void> => {
    if (sendInFlightRef.current) return
    if (!submitAsNo) {
      await handleAcceptPlan()
      return
    }
    sendInFlightRef.current = true
    const submitted = {
      ...emptyComposerDraftSnapshot(),
      text,
      segments: richRef.current?.getSegments() ?? []
    }
    richRef.current?.clear()
    try {
      await startTurnWithOptimisticUI({
        threadId,
        workspacePath,
        text: trimmed,
        fallbackThreadName: t('toast.imageMessage'),
        fileFallbackThreadName: t('toast.fileReferenceMessage'),
        attachmentFallbackThreadName: t('toast.attachmentMessage'),
        throwOnStartError: true
      })
      dismissPlanApproval(turnId)
    } catch (err) {
      const restored = mergeRestoredComposerDraft(submitted, {
        ...emptyComposerDraftSnapshot(),
        text: richRef.current?.getText() ?? '',
        segments: richRef.current?.getSegments() ?? []
      })
      richRef.current?.setContent({ text: restored.text, segments: restored.segments })
      addToast(err instanceof Error ? err.message : String(err), 'error')
    }
    sendInFlightRef.current = false
  }, [dismissPlanApproval, handleAcceptPlan, submitAsNo, t, text, threadId, trimmed, turnId, workspacePath])

  const selectAdjustmentRow = useCallback((): void => {
    setSelectedIndex(1)
    window.setTimeout(() => {
      richRef.current?.focus()
    }, 0)
  }, [])

  const handleEditorFocusChange = useCallback((focused: boolean): void => {
    setEditorFocused(focused)
    if (focused) setSelectedIndex(1)
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || !inSameSideChat(rootRef.current, event.target)) return
      if (event.key === 'Escape') {
        event.preventDefault()
        void handleDismissPlan()
        return
      }

      if (isEditableTarget(event.target) || event.metaKey || event.ctrlKey || event.altKey) return

      if (event.key === 'ArrowUp' || event.key === 'k') {
        event.preventDefault()
        setSelectedIndex(0)
      } else if (event.key === 'ArrowDown' || event.key === 'j') {
        event.preventDefault()
        selectAdjustmentRow()
      } else if (event.key === '1') {
        event.preventDefault()
        void handleAcceptPlan()
      } else if (event.key === '2') {
        event.preventDefault()
        selectAdjustmentRow()
      } else if (event.key === 'Enter' && !isActivatableTarget(event.target)) {
        event.preventDefault()
        if (finishAnswerDictation(voiceScope)) return
        if (selectedIndex === 0) {
          void handleAcceptPlan()
        } else {
          void handleSubmit()
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [handleAcceptPlan, handleDismissPlan, handleSubmit, selectAdjustmentRow, selectedIndex, voiceScope])

  const processingDictation = useAnswerDictationProcessing(voiceScope)
  const acceptSelected = selectedIndex === 0
  const adjustmentSelected = selectedIndex === 1
  const provider = useComposerProvider(desktopPluginSurfaceContext?.provider?.id, threadId)
  const mascotSurfaceContext = desktopPluginSurfaceContext ?? {
    workspacePath,
    threadId,
    mode: 'plan',
    busy: false,
    awaitingApproval: true,
    variant: 'default',
    minimalChrome: false,
    provider
  } as const

  return (
    <div ref={rootRef} style={composerDockStyle}>
      <ConversationColumn>
        <ComposerShell
          before={<DesktopPluginSurface name="composer.before" context={mascotSurfaceContext} />}
          desktopPluginSurfaceContext={mascotSurfaceContext}
          dragOver={false}
          dropLabel=""
          onDragOver={(e) => e.preventDefault()}
          onDragLeave={(e) => e.preventDefault()}
          onDrop={(e) => e.preventDefault()}
          focused={editorFocused}
          showMascot
          mascotInteraction={DECISION_MASCOT}
          petSurface="decision"
          mascotReasoningEffort={mascotEffectState.reasoningEffort}
          mascotSpeed={mascotEffectState.speed}
          mascotHandoff
          editor={(
            <div style={decisionComposerBodyStyle}>
              <div style={decisionComposerTitleStyle}>{t('planApproval.title')}</div>
              <div style={decisionComposerChoiceListStyle}>
                <ComposerChoiceRow
                  index={0}
                  label={t('planApproval.yes')}
                  selected={acceptSelected}
                  canMoveUp={false}
                  canMoveDown
                  density="decision"
                  onSelect={() => {
                    void handleAcceptPlan()
                  }}
                />
                <ComposerChoiceInputRow
                  ref={richRef}
                  index={1}
                  selected={adjustmentSelected}
                  canMoveUp
                  voiceScope={voiceScope}
                  placeholder={t('planApproval.noPlaceholder')}
                  onSelect={selectAdjustmentRow}
                  onSubmit={() => {
                    void handleSubmit()
                  }}
                  onChange={() => {
                    setContentRevision((n) => n + 1)
                  }}
                  onFocusChange={handleEditorFocusChange}
                />
              </div>
            </div>
          )}
          footerLeading={(
            <ComposerToolbarLeadingSlots context={mascotSurfaceContext} />
          )}
          footerAction={(
            <ComposerToolbarTrailingSlots
              context={mascotSurfaceContext}
              style={decisionComposerFooterActionsStyle}
              submit={(
                <>
                  <DecisionDismissButton
                    label={t('planApproval.dismissHint')}
                    onClick={() => { void handleDismissPlan() }}
                    ariaLabel={t('planApproval.dismissHint')}
                    tooltipLabel={t('planApproval.escKey')}
                    shortcut={ACTION_SHORTCUTS.cancel}
                  />
                  <DecisionSubmitButton
                    label={t('planApproval.submit')}
                    onClick={() => {
                      if (!finishAnswerDictation(voiceScope)) void handleSubmit()
                    }}
                    disabled={sendInFlightRef.current || processingDictation}
                  />
                </>
              )}
            />
          )}
          belowFooter={(
            <ComposerStatusContent context={mascotSurfaceContext} />
          )}
        />
        <DesktopPluginSurface name="composer.after" context={mascotSurfaceContext} />
      </ConversationColumn>
    </div>
  )
}

function isEditableTarget(target: EventTarget | null): boolean {
  const element = target instanceof Element
    ? target
    : target instanceof Node
      ? target.parentElement
      : null
  if (!element) return false
  if (element.closest('[contenteditable="true"]')) return true
  const tag = element.tagName.toLowerCase()
  return tag === 'input' || tag === 'textarea' || tag === 'select'
}

const composerDockStyle: CSSProperties = {
  flexShrink: 0,
  padding: '0 var(--dc-conversation-gutter, clamp(20px, 4vw, 40px))'
}

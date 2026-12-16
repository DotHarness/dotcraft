import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject
} from 'react'
import type { DesktopPluginComposerSurfaceContext } from '@dotcraft/plugin'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useT } from '../../contexts/LocaleContext'
import { Input } from '../ui/Input'
import type { PendingUserInputRequest } from '../../stores/conversationStore'
import { useConversationStore } from '../../stores/conversationStore'
import { addToast } from '../../stores/toastStore'
import { useUserInputAutoResolutionStore } from '../../stores/userInputAutoResolutionStore'
import { interruptTurn } from '../../utils/interruptTurn'
import { ComposerShell, DECISION_MASCOT } from './ComposerShell'
import { ConversationColumn } from './ConversationColumn'
import { useComposerProvider } from './useComposerProvider'
import { ComposerChoiceInputRow, finishAnswerDictation, useAnswerDictating, useAnswerDictationProcessing, useAnswerVoiceScope } from './ComposerChoiceInputRow'
import type { RichInputAreaHandle } from './RichInputArea'
import { useChoiceConfirmation } from './useChoiceConfirmation'
import { DesktopPluginSurface } from '../desktopPlugins/DesktopPluginSurface'
import { inSameSideChat } from '../sideChat/sideChatScope'
import {
  ComposerStatusContent,
  ComposerToolbarLeadingSlots,
  ComposerToolbarTrailingSlots
} from './ComposerSurfaceSlots'
import {
  DecisionDismissButton,
  DecisionSubmitButton,
  decisionComposerBodyStyle,
  decisionComposerChoiceListStyle,
  decisionComposerFooterActionsStyle,
  decisionComposerTitleRowStyle,
  decisionComposerTitleStyle,
  isActivatableTarget
} from './DecisionComposerChrome'
import {
  ComposerChoiceArrowHints,
  ComposerChoiceRow,
  composerChoiceNumberStyle,
  composerChoiceRowStyle
} from './ComposerChoiceRow'
import {
  DEFAULT_COMPOSER_MASCOT_EFFECT_STATE,
  type ComposerMascotEffectState
} from './composerMascotEffectState'

interface RequestUserInputResponse {
  answers: Record<string, { answers: string[] }>
}

interface RequestUserInputComposerProps {
  request: PendingUserInputRequest
  onResponseAccepted?: () => void
  onResolved?: () => void
  mascotEffectState?: ComposerMascotEffectState
  desktopPluginSurfaceContext?: DesktopPluginComposerSurfaceContext
  showMascot?: boolean
}

export function RequestUserInputComposer({
  request,
  onResponseAccepted,
  onResolved,
  mascotEffectState = DEFAULT_COMPOSER_MASCOT_EFFECT_STATE,
  desktopPluginSurfaceContext,
  showMascot = true
}: RequestUserInputComposerProps): JSX.Element | null {
  const t = useT()
  const rootRef = useRef<HTMLDivElement>(null)
  const choicesRef = useRef<HTMLDivElement>(null)
  const [currentQuestion, setCurrentQuestion] = useState(0)
  const [editingOther, setEditingOther] = useState(false)
  const [selected, setSelected] = useState<number[]>([])
  const [otherText, setOtherText] = useState<string[]>([])
  const otherInputRef = useRef<HTMLInputElement | null>(null)
  const otherEditorRef = useRef<RichInputAreaHandle | null>(null)
  const voiceScope = useAnswerVoiceScope()
  const sentEmptyRef = useRef(false)
  const respondingRef = useRef(false)
  const autoResolution = useUserInputAutoResolutionStore((state) =>
    state.states.get(request.requestId))
  const [now, setNow] = useState(Date.now())

  useEffect(() => {
    sentEmptyRef.current = false
    respondingRef.current = false
    setCurrentQuestion(0)
    setSelected(request.questions.map(() => 0))
    setOtherText(request.questions.map(() => ''))
  }, [request.requestId, request.questions])

  const respond = useCallback((response: RequestUserInputResponse): void => {
    if (respondingRef.current) return
    respondingRef.current = true
    window.api.appServer
      .sendServerResponse(request.bridgeId, response)
      .then(() => {
        if (onResolved) onResolved()
        else useConversationStore.getState().onUserInputResolved()
        onResponseAccepted?.()
      })
      .catch((err: unknown) => {
        respondingRef.current = false
        addToast(
          t('userInput.sendFailed', {
            error: err instanceof Error ? err.message : String(err)
          }),
          'error'
        )
      })
  }, [onResolved, onResponseAccepted, request.bridgeId, t])

  const dictating = useAnswerDictating(voiceScope)
  const processingDictation = useAnswerDictationProcessing(voiceScope)
  const optionsDisabled = dictating || processingDictation
  const questionCount = request.questions.length

  const safeQuestionIndex = Math.max(0, Math.min(currentQuestion, questionCount - 1))
  const question = request.questions[safeQuestionIndex] ?? {
    id: '',
    header: '',
    question: '',
    isOther: true,
    options: []
  }
  const hasOther = question.isOther !== false
  const otherIndex = question.options.length
  const optionCount = question.options.length + (hasOther ? 1 : 0)
  const selectedIndex = Math.min(selected[safeQuestionIndex] ?? 0, Math.max(optionCount - 1, 0))
  const isOtherSelected = hasOther && selectedIndex === otherIndex
  const canMoveUp = selectedIndex > 0
  const canMoveDown = selectedIndex + 1 < optionCount
  const canGoPreviousQuestion = safeQuestionIndex > 0
  const canGoNextQuestion = safeQuestionIndex + 1 < questionCount

  const questionKey = `${request.requestId}:${safeQuestionIndex}`

  const choiceConfirmation = useChoiceConfirmation((key) => {
    if (key !== questionKey) return
    if (canGoNextQuestion && rootRef.current?.contains(document.activeElement)) rootRef.current.focus()
    submit()
  })

  const updateSelected = (index: number): void => {
    choiceConfirmation.cancel()
    const clamped = Math.min(Math.max(index, 0), Math.max(optionCount - 1, 0))
    setSelected((prev) => {
      const next = [...prev]
      next[safeQuestionIndex] = clamped
      return next
    })
  }

  const choose = (option: number): void => {
    if (choiceConfirmation.isPending()) return
    updateSelected(option)
    choiceConfirmation.start(questionKey)
  }

  const moveSelection = (next: number): void => {
    if (optionsDisabled || choiceConfirmation.isPending()) return
    updateSelected(next)
    const choices = choicesRef.current
    const row = next < otherIndex ? choices?.children[next] : null
    if (row instanceof HTMLElement && choices?.contains(document.activeElement)) row.focus()
  }

  const updateOther = (value: string): void => {
    setOtherText((prev) => {
      const next = [...prev]
      next[safeQuestionIndex] = value
      return next
    })
  }

  const buildResponse = (): RequestUserInputResponse => {
    const answers: Record<string, { answers: string[] }> = {}
    request.questions.forEach((q, index) => {
      const choice = selected[index] ?? 0
      if (choice < q.options.length) {
        answers[q.id] = { answers: [q.options[choice]?.label ?? ''] }
        return
      }
      const text = (otherText[index] ?? '').trim()
      answers[q.id] = { answers: [text ? `user_note: ${text}` : t('userInput.other')] }
    })
    return { answers }
  }

  const submit = useCallback((): void => {
    choiceConfirmation.cancel()
    if (safeQuestionIndex + 1 < questionCount) {
      setCurrentQuestion((index) => index + 1)
      return
    }
    respond(buildResponse())
  }, [buildResponse, choiceConfirmation, questionCount, respond, safeQuestionIndex])

  const dismiss = useCallback((): void => {
    choiceConfirmation.cancel()
    if (!request.isBlocking) {
      respond({ answers: {} })
      return
    }
    void interruptTurn({
      threadId: request.threadId,
      turnId: request.turnId,
      onError: (error) => {
        addToast(t('composer.stopFailed', {
          error: error instanceof Error ? error.message : String(error)
        }), 'error')
      }
    }).then((interrupted) => {
      if (interrupted) void window.api.appServer.cancelServerRequest(request.bridgeId)
    })
  }, [choiceConfirmation, request.bridgeId, request.isBlocking, request.threadId, request.turnId, respond, t])

  useEffect(() => {
    if (request.questions.length === 0 && !sentEmptyRef.current) {
      sentEmptyRef.current = true
      dismiss()
    }
  }, [dismiss, request.questions.length])

  useEffect(() => {
    if (autoResolution?.phase !== 'scheduled' || autoResolution.deadlineAt == null) return
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 1_000)
    return () => window.clearInterval(timer)
  }, [autoResolution?.deadlineAt, autoResolution?.phase])

  const snoozeAutoResolution = useCallback((): void => {
    if (request.isBlocking) return
    void window.api.appServer.snoozeUserInputAutoResolution(request.threadId, request.requestId)
  }, [request.isBlocking, request.requestId, request.threadId])

  const goPreviousQuestion = useCallback((): void => {
    choiceConfirmation.cancel()
    setCurrentQuestion((index) => Math.max(index - 1, 0))
  }, [choiceConfirmation])

  const goNextQuestion = useCallback((): void => {
    choiceConfirmation.cancel()
    setCurrentQuestion((index) => Math.min(index + 1, questionCount - 1))
  }, [choiceConfirmation, questionCount])

  useEffect(() => {
    if (!isOtherSelected) return
    const secret = question.isSecret === true
    window.setTimeout(() => {
      if (secret) otherInputRef.current?.focus()
      else otherEditorRef.current?.focus()
    }, 0)
  }, [isOtherSelected, question.isSecret, safeQuestionIndex])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (!inSameSideChat(rootRef.current, event.target)) return
      const editingText = isEditableTarget(event.target)

      if (event.key === 'Escape') {
        event.preventDefault()
        dismiss()
        return
      }

      if (editingText) return

      if (event.key === 'ArrowUp' || event.key === 'k') {
        event.preventDefault()
        moveSelection(selectedIndex - 1)
      } else if (event.key === 'ArrowDown' || event.key === 'j') {
        event.preventDefault()
        moveSelection(selectedIndex + 1)
      } else if (/^[1-9]$/.test(event.key)) {
        const index = Number(event.key) - 1
        if (index < optionCount) {
          event.preventDefault()
          if (optionsDisabled) return
          if (index < otherIndex) choose(index)
          else moveSelection(index)
        }
      } else if (event.key === 'ArrowLeft') {
        if (questionCount > 1) {
          event.preventDefault()
          goPreviousQuestion()
        }
      } else if (event.key === 'ArrowRight') {
        if (questionCount > 1) {
          event.preventDefault()
          goNextQuestion()
        }
      } else if (event.key === 'Enter' && !event.defaultPrevented && !isActivatableTarget(event.target)) {
        event.preventDefault()
        if (!choiceConfirmation.isPending() && !finishAnswerDictation(voiceScope)) submit()
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [choiceConfirmation, dismiss, goNextQuestion, goPreviousQuestion, optionCount, optionsDisabled, questionCount, selectedIndex, submit, voiceScope])

  if (questionCount === 0) return null

  const questionText = question.question.trim() || question.header.trim() || question.id
  const primaryLabel = safeQuestionIndex + 1 < questionCount
    ? t('userInput.continue')
    : t('userInput.submit')
  const progressLabel = t('userInput.progress', {
    current: String(safeQuestionIndex + 1),
    total: String(questionCount)
  })
  const countdownSeconds = autoResolution?.phase === 'scheduled'
    && autoResolution.deadlineAt != null
    ? Math.max(0, Math.ceil((autoResolution.deadlineAt - now) / 1_000))
    : null
  const visibleCountdownSeconds = countdownSeconds != null && countdownSeconds <= 60
    ? countdownSeconds
    : null
  const provider = useComposerProvider(desktopPluginSurfaceContext?.provider?.id)
  const mascotSurfaceContext = desktopPluginSurfaceContext ?? {
    workspacePath: null,
    threadId: null,
    mode: 'agent',
    busy: false,
    awaitingApproval: true,
    variant: 'default',
    minimalChrome: false,
    provider
  } as const

  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      style={composerDockStyle}
      data-user-input-request="true"
      onPointerDownCapture={snoozeAutoResolution}
      onKeyDownCapture={snoozeAutoResolution}
    >
      <ConversationColumn>
        <ComposerShell
          before={<DesktopPluginSurface name="composer.before" context={mascotSurfaceContext} />}
          desktopPluginSurfaceContext={mascotSurfaceContext}
          dragOver={false}
          dropLabel=""
          onDragOver={(e) => e.preventDefault()}
          onDragLeave={(e) => e.preventDefault()}
          onDrop={(e) => e.preventDefault()}
          focused={editingOther}
          showMascot={showMascot}
          mascotInteraction={DECISION_MASCOT}
          petSurface="decision"
          mascotReasoningEffort={mascotEffectState.reasoningEffort}
          mascotSpeed={mascotEffectState.speed}
          mascotHandoff
          editor={(
            <div style={decisionComposerBodyStyle}>
              <div style={decisionComposerTitleRowStyle}>
                <div style={questionStyle}>{questionText}</div>
                {questionCount > 1 && (
                  <div style={questionNavStyle} aria-label={progressLabel}>
                    <button
                      type="button"
                      onClick={goPreviousQuestion}
                      disabled={!canGoPreviousQuestion}
                      aria-label={t('userInput.previousQuestion')}
                      style={questionNavButtonStyle(!canGoPreviousQuestion)}
                    >
                      <ChevronLeft size={15} strokeWidth={1.9} aria-hidden="true" />
                    </button>
                    <span style={questionProgressStyle}>{progressLabel}</span>
                    <button
                      type="button"
                      onClick={goNextQuestion}
                      disabled={!canGoNextQuestion}
                      aria-label={t('userInput.nextQuestion')}
                      style={questionNavButtonStyle(!canGoNextQuestion)}
                    >
                      <ChevronRight size={15} strokeWidth={1.9} aria-hidden="true" />
                    </button>
                  </div>
                )}
              </div>
              <div ref={choicesRef} style={decisionComposerChoiceListStyle}>
                {question.options.map((option, index) => (
                  <ComposerChoiceRow
                    key={`${question.id}:${option.label}:${index}`}
                    index={index}
                    label={option.label}
                    description={option.description}
                    selected={selectedIndex === index}
                    canMoveUp={canMoveUp}
                    canMoveDown={canMoveDown}
                    density="decision"
                    descriptionAriaLabel={t('userInput.optionDescriptionAria', { option: option.label || question.header })}
                    disabled={optionsDisabled}
                    onSelect={(clickCount) => {
                      // The tail of a double-click must not answer the question that just appeared.
                      if (clickCount <= 1) choose(index)
                    }}
                  />
                ))}
                {hasOther && question.isSecret !== true && (
                  <ComposerChoiceInputRow
                    key={question.id}
                    ref={otherEditorRef}
                    index={otherIndex}
                    selected={isOtherSelected}
                    canMoveUp={canMoveUp}
                    value={otherText[safeQuestionIndex] ?? ''}
                    voiceScope={voiceScope}
                    placeholder={t('userInput.otherPlaceholder')}
                    onSelect={() => updateSelected(otherIndex)}
                    onChange={(value) => {
                      if (!isOtherSelected) updateSelected(otherIndex)
                      updateOther(value)
                    }}
                    onFocusChange={setEditingOther}
                    onSubmit={submit}
                  />
                )}
                {hasOther && question.isSecret === true && (
                  <SecretOtherRow
                    index={otherIndex}
                    selected={isOtherSelected}
                    value={otherText[safeQuestionIndex] ?? ''}
                    canMoveUp={canMoveUp}
                    canMoveDown={canMoveDown}
                    inputRef={otherInputRef}
                    onSelect={() => updateSelected(otherIndex)}
                    onEditingChange={setEditingOther}
                    onChange={updateOther}
                    onSubmit={submit}
                  />
                )}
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
                    label={t('userInput.dismiss')}
                    onClick={dismiss}
                    ariaLabel={t('userInput.dismiss')}
                  />
                  {visibleCountdownSeconds != null && (
                    <span className="request-user-input-countdown" aria-live="polite">
                      {t('userInput.autoDismissCountdown', { seconds: visibleCountdownSeconds })}
                    </span>
                  )}
                  <DecisionSubmitButton label={primaryLabel} disabled={processingDictation} onClick={() => { if (!finishAnswerDictation(voiceScope)) submit() }} />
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

const composerDockStyle: CSSProperties = {
  flexShrink: 0,
  outline: 'none',
  padding: '0 var(--dc-conversation-gutter, clamp(20px, 4vw, 40px))'
}

function SecretOtherRow({
  index,
  selected,
  value,
  canMoveUp,
  canMoveDown,
  inputRef,
  onSelect,
  onEditingChange,
  onChange,
  onSubmit
}: {
  index: number
  selected: boolean
  value: string
  canMoveUp: boolean
  canMoveDown: boolean
  inputRef: RefObject<HTMLInputElement | null>
  onSelect: () => void
  onEditingChange: (editing: boolean) => void
  onChange: (value: string) => void
  onSubmit: () => void
}): JSX.Element {
  const t = useT()
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const highlighted = hovered || focused

  return (
    <div
      role="button"
      tabIndex={selected ? -1 : 0}
      aria-pressed={selected}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(event) => {
        const nextTarget = event.relatedTarget
        if (!(nextTarget instanceof Node) || !event.currentTarget.contains(nextTarget)) {
          setFocused(false)
        }
      }}
      onClick={(event) => {
        onSelect()
        if (!(event.target instanceof HTMLInputElement)) {
          inputRef.current?.focus()
        }
      }}
      onKeyDown={(event: ReactKeyboardEvent<HTMLDivElement>) => {
        if (!selected && (event.key === 'Enter' || event.key === ' ')) {
          event.preventDefault()
          onSelect()
        }
      }}
      style={composerChoiceRowStyle(selected, false, highlighted, 'decision')}
      aria-label={`${index + 1}. ${t('userInput.other')}`}
    >
      <span style={composerChoiceNumberStyle('decision')}>{index + 1}.</span>
      <div style={{ flex: '1 1 auto', minWidth: 0 }}>
        <Input
          ref={inputRef}
          bare
          type="password"
          value={value}
          onFocus={() => {
            onSelect()
            onEditingChange(true)
          }}
          onBlur={() => onEditingChange(false)}
          onChange={(event) => onChange(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              onSubmit()
            }
          }}
          placeholder={t('userInput.otherPlaceholder')}
          style={otherInputStyle(selected || focused || value.trim().length > 0)}
        />
      </div>
      {selected && <ComposerChoiceArrowHints canMoveUp={canMoveUp} canMoveDown={canMoveDown} />}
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

const questionNavStyle: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: '2px',
  minHeight: '20px',
  color: 'var(--text-dimmed)',
  flexShrink: 0
}

function questionNavButtonStyle(disabled: boolean): CSSProperties {
  return {
    width: '20px',
    height: '20px',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: '5px',
    border: '1px solid transparent',
    background: 'transparent',
    color: disabled ? 'var(--text-dimmed)' : 'var(--text-secondary)',
    opacity: disabled ? 0.4 : 1,
    cursor: disabled ? 'default' : 'var(--cursor-interaction)',
    padding: 0
  }
}

const questionStyle: CSSProperties = {
  ...decisionComposerTitleStyle
}

const questionProgressStyle: CSSProperties = {
  color: 'var(--text-dimmed)',
  fontSize: 'var(--conversation-meta-size)',
  lineHeight: 'var(--conversation-meta-line-height)',
  fontWeight: 500,
  whiteSpace: 'nowrap'
}

function otherInputStyle(active: boolean): CSSProperties {
  return {
    width: '100%',
    border: 'none',
    outline: 'none',
    background: 'transparent',
    color: active ? 'var(--text-primary)' : 'var(--text-dimmed)',
    padding: 0,
    fontSize: 'var(--text-body-size)',
    lineHeight: 'var(--text-body-line-height)',
    fontWeight: 'var(--conversation-font-weight)'
  }
}

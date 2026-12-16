import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { ChevronLeft, ChevronRight, CornerDownLeft, MessageCircleQuestion } from 'lucide-react'
import { useT } from '../../contexts/LocaleContext'
import { Button } from '../ui/Button'
import type { ConversationItem, ConversationTurn } from '../../types/conversation'
import { useAsyncQuestionStore, type AsyncQuestionDraft } from '../../stores/asyncQuestionStore'
import { addToast } from '../../stores/toastStore'
import { sendComposerFollowUp } from '../../utils/composerFollowUp'
import {
  formatAsyncQuestionReply,
  openAsyncQuestions,
  type AsyncQuestion,
  type AsyncQuestionReply
} from '../../utils/asyncQuestions'
import { decisionComposerChoiceListStyle, decisionComposerTitleStyle } from './DecisionComposerChrome'
import css from './AsyncQuestionDock.module.css'
import { ComposerChoiceRow } from './ComposerChoiceRow'
import {
  ComposerChoiceInput,
  ComposerChoiceInputRow,
  finishAnswerDictation,
  useAnswerDictating,
  useAnswerDictationProcessing,
  useAnswerVoiceScope
} from './ComposerChoiceInputRow'
import type { RichInputAreaHandle } from './RichInputArea'

const EMPTY_DRAFT: AsyncQuestionDraft = { selectedOption: null, text: '' }
const CHOICE_CONFIRM_MS = 180

export interface AsyncQuestionDockProps {
  questions: AsyncQuestion[]
  drafts: Record<string, AsyncQuestionDraft>
  submitting?: boolean
  onDraftChange: (questionKey: string, draft: AsyncQuestionDraft) => void
  onSkip: (questionKey: string) => void
  onSubmit: (replies: AsyncQuestionReply[], submittedKeys: string[]) => void
}

export function AsyncQuestionDock({
  questions,
  drafts,
  submitting = false,
  onDraftChange,
  onSkip,
  onSubmit
}: AsyncQuestionDockProps): JSX.Element | null {
  const t = useT()
  const [currentKey, setCurrentKey] = useState<string | null>(null)
  const cardRef = useRef<HTMLDivElement>(null)
  const choicesRef = useRef<HTMLDivElement>(null)
  const otherInputRef = useRef<RichInputAreaHandle | null>(null)
  const choiceTimerRef = useRef<number | null>(null)
  const confirmChoiceRef = useRef<(questionKey: string) => void>(() => {})
  const voiceScope = useAnswerVoiceScope()
  const dictating = useAnswerDictating(voiceScope)
  const processingDictation = useAnswerDictationProcessing(voiceScope)
  const index = Math.max(0, questions.findIndex((question) => question.key === currentKey))
  const question = questions[index]

  useEffect(() => {
    if (question && question.key !== currentKey) setCurrentKey(question.key)
  }, [currentKey, question])

  const cancelChoice = (): void => {
    if (choiceTimerRef.current === null) return
    window.clearTimeout(choiceTimerRef.current)
    choiceTimerRef.current = null
  }

  useEffect(() => cancelChoice, [])

  if (!question) return null

  const draftOf = (entry: AsyncQuestion): AsyncQuestionDraft => drafts[entry.key] ?? EMPTY_DRAFT
  const answerOf = (entry: AsyncQuestion): string => {
    const entryDraft = draftOf(entry)
    return (entryDraft.selectedOption ?? entryDraft.text).trim()
  }
  const draft = draftOf(question)
  const hasOptions = question.options.length > 0
  const optionIndex = draft.selectedOption != null ? question.options.indexOf(draft.selectedOption) : -1
  const otherIndex = question.options.length
  const selectedIndex = optionIndex >= 0 ? optionIndex : draft.text.length > 0 ? otherIndex : -1
  const isLast = index + 1 >= questions.length
  const canSend = !submitting && answerOf(question).length > 0
  const optionsDisabled = submitting || dictating || processingDictation

  const select = (next: number): void => {
    cancelChoice()
    const clamped = Math.min(Math.max(next, 0), otherIndex)
    if (clamped < otherIndex) {
      onDraftChange(question.key, { selectedOption: question.options[clamped] ?? null, text: '' })
      return
    }
    if (optionIndex >= 0) onDraftChange(question.key, { selectedOption: null, text: draft.text })
    window.setTimeout(() => otherInputRef.current?.focus(), 0)
  }

  const choose = (option: number): void => {
    if (choiceTimerRef.current !== null) return
    select(option)
    choiceTimerRef.current = window.setTimeout(() => {
      choiceTimerRef.current = null
      confirmChoiceRef.current(question.key)
    }, CHOICE_CONFIRM_MS)
  }

  const goTo = (next: number): void => {
    cancelChoice()
    const target = questions[next]
    if (target) setCurrentKey(target.key)
  }

  const send = (): void => {
    cancelChoice()
    if (!canSend) return
    if (!isLast) {
      goTo(index + 1)
      return
    }
    const answered = questions
      .map((entry) => ({ key: entry.key, reply: { questionItemId: entry.id, question: entry.title, answer: answerOf(entry) } }))
      .filter((entry) => entry.reply.answer.length > 0)
    onSubmit(answered.map((entry) => entry.reply), answered.map((entry) => entry.key))
  }

  confirmChoiceRef.current = (questionKey) => {
    if (questionKey !== question.key) return
    if (!isLast && cardRef.current?.contains(document.activeElement)) cardRef.current.focus()
    send()
  }

  const skip = (): void => {
    if (submitting) return
    cancelChoice()
    const next = questions[index + 1] ?? questions[index - 1]
    setCurrentKey(next?.key ?? null)
    onSkip(question.key)
  }

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Enter') {
      event.stopPropagation()
      if (event.target === event.currentTarget && !optionsDisabled) {
        event.preventDefault()
        send()
      }
      return
    }
    if (isEditableTarget(event.target) || !hasOptions) return
    const arrow = event.key === 'ArrowUp' || event.key === 'ArrowDown'
    const number = /^[1-9]$/.test(event.key) ? Number(event.key) - 1 : -1
    if (!arrow && (number < 0 || number > otherIndex)) return
    event.preventDefault()
    event.stopPropagation()
    if (optionsDisabled || choiceTimerRef.current !== null) return
    if (!arrow) {
      if (number < otherIndex) choose(number)
      else select(otherIndex)
      return
    }
    const next = event.key === 'ArrowDown' ? selectedIndex + 1 : Math.max(selectedIndex - 1, 0)
    select(next)
    const row = next < otherIndex ? choicesRef.current?.children[next] : null
    if (row instanceof HTMLElement) row.focus()
  }

  const progress = t('userInput.progress', { current: String(index + 1), total: String(questions.length) })

  return (
    <div ref={cardRef} tabIndex={-1} className={css.card} data-async-question={question.id} onKeyDown={onKeyDown}>
      <div className={css.header}>
        <span className={css.headerTitle}>
          <MessageCircleQuestion size={13} aria-hidden="true" className={css.headerIcon} />
          <span>{t('asyncQuestion.header')}</span>
        </span>
        {questions.length > 1 && (
          <span className={css.pager} aria-label={progress}>
            <button
              type="button"
              aria-label={t('userInput.previousQuestion')}
              disabled={index === 0}
              onClick={() => goTo(index - 1)}
              className={css.pagerButton}
            >
              <ChevronLeft size={15} strokeWidth={1.9} aria-hidden="true" />
            </button>
            <span className={css.pagerLabel}>{progress}</span>
            <button
              type="button"
              aria-label={t('userInput.nextQuestion')}
              disabled={isLast}
              onClick={() => goTo(index + 1)}
              className={css.pagerButton}
            >
              <ChevronRight size={15} strokeWidth={1.9} aria-hidden="true" />
            </button>
          </span>
        )}
      </div>
      <div className={css.body}>
        <div style={decisionComposerTitleStyle}>{question.title}</div>
        {hasOptions ? (
          <div ref={choicesRef} style={decisionComposerChoiceListStyle}>
            {question.options.map((option, optionAt) => (
              <ComposerChoiceRow
                key={`${question.key}:${optionAt}`}
                index={optionAt}
                label={option}
                selected={selectedIndex === optionAt}
                canMoveUp={selectedIndex > 0}
                canMoveDown={selectedIndex < otherIndex}
                density="decision"
                disabled={optionsDisabled}
                onSelect={(clickCount) => {
                  // The tail of a double-click must not answer the question that just appeared.
                  if (clickCount <= 1) choose(optionAt)
                }}
              />
            ))}
            <ComposerChoiceInputRow
              key={question.key}
              ref={otherInputRef}
              index={otherIndex}
              selected={selectedIndex === otherIndex}
              canMoveUp={selectedIndex > 0}
              value={draft.text}
              voiceScope={voiceScope}
              placeholder={t('asyncQuestion.otherPlaceholder')}
              disabled={submitting}
              onSelect={() => select(otherIndex)}
              onChange={(text) => onDraftChange(question.key, { selectedOption: null, text })}
              onSubmit={send}
            />
          </div>
        ) : (
          <div className={css.replyRow}>
            <ComposerChoiceInput
              key={question.key}
              ref={otherInputRef}
              value={draft.text}
              voiceScope={voiceScope}
              disabled={submitting}
              placeholder={t('asyncQuestion.replyPlaceholder')}
              onChange={(text) => onDraftChange(question.key, { selectedOption: null, text })}
              onSubmit={send}
            />
          </div>
        )}
        <div className={css.footer}>
          <Button variant="outline" size="sm" disabled={submitting || dictating || processingDictation} onClick={skip}>
            {t('asyncQuestion.skip')}
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={processingDictation || (!canSend && !dictating)}
            loading={submitting && isLast}
            onClick={() => {
              if (!finishAnswerDictation(voiceScope)) send()
            }}
          >
            <span>{isLast ? t('asyncQuestion.send') : t('asyncQuestion.next')}</span>
            <CornerDownLeft size={14} strokeWidth={1.9} aria-hidden="true" />
          </Button>
        </div>
      </div>
    </div>
  )
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  const tag = target.tagName.toLowerCase()
  return tag === 'input' || tag === 'textarea' || target.closest('[contenteditable="true"]') != null
}

export function useComposerAsyncQuestions(turn: ConversationTurn | undefined): AsyncQuestion[] {
  const skipped = useAsyncQuestionStore((state) => state.skipped)
  const submitted = useAsyncQuestionStore((state) => state.submitted)
  return useMemo(
    () => openAsyncQuestions(turn).filter((question) => !skipped[question.key] && !(question.key in submitted)),
    [skipped, submitted, turn]
  )
}

export function ComposerAsyncQuestionDock({
  questions,
  threadId,
  workspacePath,
  activeTurnId,
  onSubmitText
}: {
  questions: AsyncQuestion[]
  threadId: string
  workspacePath: string
  activeTurnId: string | null
  onSubmitText?: (text: string) => Promise<void>
}): JSX.Element | null {
  const t = useT()
  const drafts = useAsyncQuestionStore((state) => state.drafts)
  const submitting = useAsyncQuestionStore((state) => questions.some((question) => state.submitting[question.key]))
  const store = useAsyncQuestionStore.getState

  const submit = (replies: AsyncQuestionReply[], keys: string[]): void => {
    const text = formatAsyncQuestionReply(replies)
    store().setSubmitting(keys, true)
    const dispatch = onSubmitText
      ? onSubmitText(text)
      : sendComposerFollowUp({
          mode: 'steer',
          threadId,
          identityWorkspacePath: workspacePath,
          activeTurnId,
          input: [{ type: 'text', text }]
        }).then(() => undefined)
    void dispatch
      .then(() => store().markSubmitted(keys))
      .catch(() => addToast(t('asyncQuestion.sendFailed'), 'error'))
      .finally(() => store().setSubmitting(keys, false))
  }

  return (
    <AsyncQuestionDock
      questions={questions}
      drafts={drafts}
      submitting={submitting}
      onDraftChange={(key, draft) => store().setDraft(key, draft)}
      onSkip={(key) => store().skip(key)}
      onSubmit={submit}
    />
  )
}

export function AsyncQuestionAnswerButton({ item, turn }: { item: ConversationItem; turn: ConversationTurn }): JSX.Element | null {
  const t = useT()
  const skipped = useAsyncQuestionStore((state) => state.skipped)
  const keys = useMemo(
    () => openAsyncQuestions(turn).filter((question) => question.itemId === item.id && skipped[question.key]).map((question) => question.key),
    [item.id, skipped, turn]
  )
  if (keys.length === 0) return null
  return (
    <Button
      variant="outlineGhost"
      size="sm"
      iconLeft={<MessageCircleQuestion size={14} strokeWidth={1.9} aria-hidden="true" />}
      onClick={() => useAsyncQuestionStore.getState().reopen(keys)}
      className={css.answerButton}
    >
      {t('asyncQuestion.answer')}
    </Button>
  )
}

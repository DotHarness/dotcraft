import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { ChevronLeft, ChevronRight, CornerDownLeft, MessageCircleQuestion } from 'lucide-react'
import { useT } from '../../contexts/LocaleContext'
import { Button } from '../ui/Button'
import type { ConversationItem, ConversationTurn } from '../../types/conversation'
import { useAsyncQuestionStore } from '../../stores/asyncQuestionStore'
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
import { ComposerChoiceInput, ComposerChoiceInputRow, finishAnswerDictation, useAnswerDictating } from './ComposerChoiceInputRow'
import type { RichInputAreaHandle } from './RichInputArea'

export interface AsyncQuestionDockProps {
  questions: AsyncQuestion[]
  drafts: Record<string, string>
  submitting?: boolean
  onDraftChange: (questionId: string, draft: string) => void
  onSkip: (questionId: string) => void
  onSubmit: (replies: AsyncQuestionReply[]) => void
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
  const [currentId, setCurrentId] = useState<string | null>(null)
  const otherInputRef = useRef<RichInputAreaHandle | null>(null)
  const dictating = useAnswerDictating()
  const index = Math.max(0, questions.findIndex((question) => question.id === currentId))
  const question = questions[index]

  useEffect(() => {
    if (question && question.id !== currentId) setCurrentId(question.id)
  }, [currentId, question])

  if (!question) return null

  const answerOf = (entry: AsyncQuestion): string => drafts[entry.id] ?? ''
  const answer = answerOf(question)
  const hasOptions = question.options.length > 0
  const optionIndex = answer.trim() ? question.options.indexOf(answer) : -1
  const otherIndex = question.options.length
  const selectedIndex = optionIndex >= 0 ? optionIndex : answer.length > 0 ? otherIndex : -1
  const isLast = index + 1 >= questions.length
  const canSend = !submitting && answer.trim().length > 0

  const select = (next: number): void => {
    const clamped = Math.min(Math.max(next, 0), otherIndex)
    if (clamped < otherIndex) {
      onDraftChange(question.id, question.options[clamped] ?? '')
      return
    }
    if (optionIndex >= 0) onDraftChange(question.id, '')
    window.setTimeout(() => otherInputRef.current?.focus(), 0)
  }

  const goTo = (next: number): void => {
    const target = questions[next]
    if (target) setCurrentId(target.id)
  }

  const send = (): void => {
    if (!canSend) return
    if (!isLast) {
      goTo(index + 1)
      return
    }
    const replies = questions
      .map((entry) => ({ questionItemId: entry.id, question: entry.title, answer: answerOf(entry).trim() }))
      .filter((reply) => reply.answer.length > 0)
    onSubmit(replies)
  }

  const skip = (): void => {
    if (submitting) return
    const next = questions[index + 1] ?? questions[index - 1]
    setCurrentId(next?.id ?? null)
    onSkip(question.id)
  }

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (isEditableTarget(event.target)) return
    if (event.key === 'ArrowUp' && hasOptions) {
      event.preventDefault()
      select(selectedIndex < 0 ? 0 : selectedIndex - 1)
    } else if (event.key === 'ArrowDown' && hasOptions) {
      event.preventDefault()
      select(selectedIndex + 1)
    } else if (hasOptions && /^[1-9]$/.test(event.key) && Number(event.key) <= otherIndex + 1) {
      event.preventDefault()
      select(Number(event.key) - 1)
    }
  }

  const progress = t('userInput.progress', { current: String(index + 1), total: String(questions.length) })

  return (
    <div className={css.card} data-async-question={question.id} onKeyDown={onKeyDown}>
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
          <div style={decisionComposerChoiceListStyle}>
            {question.options.map((option, optionAt) => (
              <ComposerChoiceRow
                key={`${question.id}:${optionAt}`}
                index={optionAt}
                label={option}
                selected={selectedIndex === optionAt}
                canMoveUp={selectedIndex > 0}
                canMoveDown={selectedIndex < otherIndex}
                density="decision"
                disabled={submitting}
                onSelect={() => select(optionAt)}
              />
            ))}
            <ComposerChoiceInputRow
              ref={otherInputRef}
              index={otherIndex}
              selected={selectedIndex === otherIndex}
              canMoveUp={selectedIndex > 0}
              value={optionIndex >= 0 ? '' : answer}
              placeholder={t('asyncQuestion.otherPlaceholder')}
              disabled={submitting}
              onSelect={() => select(otherIndex)}
              onChange={(value) => onDraftChange(question.id, value)}
              onSubmit={send}
            />
          </div>
        ) : (
          <div className={css.replyRow}>
            <ComposerChoiceInput
              ref={otherInputRef}
              value={answer}
              disabled={submitting}
              placeholder={t('asyncQuestion.replyPlaceholder')}
              onChange={(value) => onDraftChange(question.id, value)}
              onSubmit={send}
            />
          </div>
        )}
        <div className={css.footer}>
          <Button variant="outline" size="sm" disabled={submitting || dictating} onClick={skip}>
            {t('asyncQuestion.skip')}
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={!canSend && !dictating}
            loading={submitting && isLast}
            onClick={() => {
              if (!finishAnswerDictation()) send()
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
    () => openAsyncQuestions(turn).filter((question) => !skipped[question.id] && !(question.id in submitted)),
    [skipped, submitted, turn]
  )
}

export function ComposerAsyncQuestionDock({
  questions,
  threadId,
  workspacePath,
  activeTurnId
}: {
  questions: AsyncQuestion[]
  threadId: string
  workspacePath: string
  activeTurnId: string | null
}): JSX.Element | null {
  const t = useT()
  const drafts = useAsyncQuestionStore((state) => state.drafts)
  const submitting = useAsyncQuestionStore((state) => questions.some((question) => state.submitting[question.id]))
  const store = useAsyncQuestionStore.getState

  const submit = (replies: AsyncQuestionReply[]): void => {
    const ids = replies.map((reply) => reply.questionItemId)
    store().setSubmitting(ids, true)
    void sendComposerFollowUp({
      mode: 'steer',
      threadId,
      identityWorkspacePath: workspacePath,
      activeTurnId,
      input: [{ type: 'text', text: formatAsyncQuestionReply(replies) }]
    })
      .then(() => store().markSubmitted(ids))
      .catch(() => addToast(t('asyncQuestion.sendFailed'), 'error'))
      .finally(() => store().setSubmitting(ids, false))
  }

  return (
    <AsyncQuestionDock
      questions={questions}
      drafts={drafts}
      submitting={submitting}
      onDraftChange={(id, draft) => store().setDraft(id, draft)}
      onSkip={(id) => store().skip(id)}
      onSubmit={submit}
    />
  )
}

export function AsyncQuestionAnswerButton({ item, turn }: { item: ConversationItem; turn: ConversationTurn }): JSX.Element | null {
  const t = useT()
  const skipped = useAsyncQuestionStore((state) => state.skipped)
  const ids = useMemo(
    () => openAsyncQuestions(turn).filter((question) => question.itemId === item.id && skipped[question.id]).map((question) => question.id),
    [item.id, skipped, turn]
  )
  if (ids.length === 0) return null
  return (
    <Button
      variant="outlineGhost"
      size="sm"
      iconLeft={<MessageCircleQuestion size={14} strokeWidth={1.9} aria-hidden="true" />}
      onClick={() => useAsyncQuestionStore.getState().reopen(ids)}
      className={css.answerButton}
    >
      {t('asyncQuestion.answer')}
    </Button>
  )
}

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Check, MessagesSquare } from 'lucide-react'
import { useLocale, useT } from '../../contexts/LocaleContext'
import { useSideChatStore } from '../../stores/sideChatStore'
import { addToast } from '../../stores/toastStore'
import type { LinkedChatSummary } from '../../../shared/linkedChats'
import { ComposerChoiceRow, composerChoiceNumberStyle, composerChoiceRowStyle } from '../conversation/ComposerChoiceRow'
import { ComposerChoiceInputRow, useAnswerVoiceScope } from '../conversation/ComposerChoiceInputRow'
import { DecisionSubmitButton } from '../conversation/DecisionComposerChrome'
import { ApprovalDecisionBody, ApprovalDecisionButtons, useApprovalDecision } from '../conversation/ApprovalDecisionComposer'
import type { PendingApproval } from '../../stores/conversationStore'
import { Button } from '../ui/Button'
import { openFollowedChat } from './followedChats'
import { useConductorRelayStore, useRelayRequests, type PendingRelay, type RelayReceipt, type RelayRequest } from './relayRequests'
import css from './RelayCards.module.css'

export function useRelayChats(threadId: string): RelayRequest[] {
  const { waiting, relayed } = useRelayRequests(threadId)
  useWatchedChats(threadId, waiting)
  return relayed
}

export function RelayCards({ threadId, requests, afterKey }: { threadId: string; requests: readonly RelayRequest[]; afterKey: string | null }): ReactNode {
  const t = useT()
  return requests.map((request) => {
    if (request.kind === 'nextStep') {
      const { chat } = request
      return (
        <div key={chat.threadId} className={css.card}>
          <div className={css.head}>
            <span className={css.sourceTitle}>{chat.title} · {chat.projectName}</span>
            <Button
              variant="secondary"
              size="sm"
              aria-label={t('threadActionCard.openChatAria', { name: chat.title })}
              onClick={() => openFollowedChat(threadId, chat, t)}
            >
              {t('threadActionCard.openChat')}
            </Button>
          </div>
          {chat.detail && <div className={css.questionText}>{chat.detail}</div>}
        </div>
      )
    }
    return request.kind === 'approval' ? (
      <RelayApprovalCard key={request.side.pendingApprovals[0]!.bridgeId} threadId={threadId} request={request} />
    ) : (
      <RelayQuestionCard key={request.side.pendingUserInput!.bridgeId} threadId={threadId} request={request} afterKey={afterKey} />
    )
  })
}

/** Attaches waiting chats in the background while the conductor is shown, without answering or cancelling on leave. */
function useWatchedChats(threadId: string, waiting: readonly LinkedChatSummary[]): void {
  const watched = useRef(new Set<string>())
  useEffect(() => {
    const store = useSideChatStore.getState()
    const next = new Set(waiting.map((chat) => chat.threadId))
    for (const id of watched.current) if (!next.has(id)) store.unwatchFollowed(id)
    for (const chat of waiting) if (!watched.current.has(chat.threadId)) void store.watchFollowed(threadId, chat)
    watched.current = next
  }, [threadId, waiting])
  useEffect(() => () => {
    for (const id of watched.current) useSideChatStore.getState().unwatchFollowed(id)
    watched.current = new Set()
  }, [threadId])
}

/** A chat's approval: once decided it leaves the conversation without a record. */
function RelayApprovalCard({ threadId, request }: { threadId: string; request: PendingRelay }): JSX.Element {
  const { chat, side } = request
  const approval = side.pendingApprovals[0]!
  const pending = useMemo<PendingApproval>(() => ({
    ...approval,
    submit: (value) => useSideChatStore.getState().respondToApproval(side.key, approval.bridgeId, value)
  }), [approval, side.key])
  const decision = useApprovalDecision(pending)
  return (
    <div className={css.card} data-testid="relay-approval">
      <RelaySource threadId={threadId} chat={chat} />
      <ApprovalDecisionBody request={pending} />
      <div className={css.footer}>
        <ApprovalDecisionButtons decision={decision} keyHints={false} />
      </div>
    </div>
  )
}

function RelayQuestionCard({ threadId, request, afterKey }: {
  threadId: string
  request: PendingRelay
  afterKey: string | null
}): JSX.Element {
  const t = useT()
  const { chat, side } = request
  const input = side.pendingUserInput!
  const questions = input.questions
  const single = questions.length === 1
  const [picked, setPicked] = useState<Array<number | null>>(() => questions.map(() => null))
  const [other, setOther] = useState<string[]>(() => questions.map(() => ''))
  const [sending, setSending] = useState(false)
  const voiceScope = useAnswerVoiceScope()

  const answerOf = (index: number, choice: number | null, otherText: string): string | null => {
    const question = questions[index]!
    if (choice === null) return null
    if (choice < question.options.length) return question.options[choice]!.label
    const text = otherText.trim()
    return text || null
  }

  const send = (choices: Array<number | null>, otherTexts: string[]): void => {
    const labels = questions.map((_, index) => answerOf(index, choices[index] ?? null, otherTexts[index] ?? ''))
    if (sending || labels.some((label) => label === null)) return
    setSending(true)
    const answers: Record<string, { answers: string[] }> = {}
    questions.forEach((question, index) => {
      const choice = choices[index]!
      answers[question.id] = { answers: [choice < question.options.length ? labels[index]! : `user_note: ${labels[index]!}`] }
    })
    window.api.appServer.sendServerResponse(input.bridgeId, { answers })
      .then(() => {
        useConductorRelayStore.getState().addReceipt({
          id: input.bridgeId,
          conductorThreadId: threadId,
          chat,
          answers: questions.map((question, index) => {
            const choice = choices[index]!
            const description = question.options[choice]?.description?.trim()
            return {
              question: question.question.trim() || question.header.trim() || question.id,
              number: choice + 1,
              answer: labels[index]!,
              ...(description ? { description } : {})
            }
          }),
          at: Date.now(),
          afterKey
        })
        useSideChatStore.getState().resolveUserInput(side.key)
      })
      .catch((error: unknown) => {
        setSending(false)
        addToast(t('userInput.sendFailed', { error: error instanceof Error ? error.message : String(error) }), 'error')
      })
  }

  const choose = (index: number, choice: number): void => {
    const next = picked.map((value, at) => at === index ? choice : value)
    setPicked(next)
    if (single && choice < questions[0]!.options.length) send(next, other)
  }

  const ready = questions.every((_, index) => answerOf(index, picked[index] ?? null, other[index] ?? '') !== null)

  return (
    <div className={css.card} data-testid="relay-question" aria-busy={sending || undefined}>
      <RelaySource threadId={threadId} chat={chat} />
      {questions.map((question, index) => {
        const otherIndex = question.options.length
        return (
          <div key={question.id} className={css.question}>
            <div className={css.questionText}>{question.question.trim() || question.header.trim() || question.id}</div>
            <div className={css.choices}>
              {question.options.map((option, choice) => (
                <ComposerChoiceRow
                  key={`${question.id}:${choice}`}
                  index={choice}
                  label={option.label}
                  description={option.description}
                  selected={picked[index] === choice}
                  canMoveUp={false}
                  canMoveDown={false}
                  density="decision"
                  disabled={sending}
                  descriptionAriaLabel={t('userInput.optionDescriptionAria', { option: option.label || question.header })}
                  onSelect={() => choose(index, choice)}
                />
              ))}
              {question.isOther !== false && (
                <ComposerChoiceInputRow
                  index={otherIndex}
                  selected={picked[index] === otherIndex}
                  canMoveUp={false}
                  disabled={sending}
                  value={other[index] ?? ''}
                  voiceScope={`${voiceScope}-${index}`}
                  placeholder={t('userInput.otherPlaceholder')}
                  onSelect={() => setPicked((list) => list.map((value, at) => at === index ? otherIndex : value))}
                  onChange={(value) => {
                    setPicked((list) => list.map((entry, at) => at === index ? otherIndex : entry))
                    setOther((list) => list.map((entry, at) => at === index ? value : entry))
                  }}
                  onSubmit={() => {
                    const choices = picked.map((value, at) => at === index ? otherIndex : value)
                    if (single) send(choices, other)
                  }}
                />
              )}
            </div>
          </div>
        )
      })}
      {!single && (
        <div className={css.footer}>
          <DecisionSubmitButton label={t('userInput.submit')} disabled={!ready || sending} keyHint={false} onClick={() => send(picked, other)} />
        </div>
      )}
    </div>
  )
}

/** An answered question kept where its card stood, collapsed to the chosen row of each question. */
export function RelayReceiptCard({ receipt }: { receipt: RelayReceipt }): JSX.Element {
  const t = useT()
  const locale = useLocale()
  const time = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(receipt.at)
  return (
    <div className={css.card} data-testid="relay-receipt" data-state="answered">
      <div className={css.head}>
        <RelaySource threadId={receipt.conductorThreadId} chat={receipt.chat} />
        <span className={css.answerMeta}>{t('conductor.relay.answered')} · {time}</span>
      </div>
      {receipt.answers.map((entry, index) => (
        <div key={index} className={css.question}>
          <div className={css.questionText}>{entry.question}</div>
          <div style={composerChoiceRowStyle(true, false, false, 'decision')} className={css.chosen}>
            <span style={composerChoiceNumberStyle('decision')}>{entry.number}.</span>
            <span className={css.chosenText}>
              <span className={css.chosenLabel}>{entry.answer}</span>
              {entry.description && <span className={css.chosenDescription}>{entry.description}</span>}
            </span>
            <Check size={14} aria-hidden="true" className={css.chosenMark} />
          </div>
        </div>
      ))}
    </div>
  )
}

function RelaySource({ threadId, chat }: { threadId: string; chat: LinkedChatSummary }): JSX.Element {
  const t = useT()
  return (
    <button type="button" className={css.source} onClick={() => openFollowedChat(threadId, chat, t)}>
      <MessagesSquare size={13} aria-hidden="true" className={css.sourceIcon} />
      <span className={css.sourceTitle}>{chat.title}</span>
      <span className={css.sourceProject}>{chat.projectName}</span>
    </button>
  )
}

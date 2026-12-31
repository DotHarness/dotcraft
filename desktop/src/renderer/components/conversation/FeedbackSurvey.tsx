import { createContext, useContext, useEffect, useMemo, useRef, type JSX, type ReactNode, type Ref, type RefObject } from 'react'
import { X } from 'lucide-react'
import { useT } from '../../contexts/LocaleContext'
import { Button } from '../ui/Button'
import { IconButton } from '../ui/IconButton'
import {
  useFeedbackSurvey,
  type FeedbackRating,
  type FeedbackSurvey as FeedbackSurveyHandle,
  type FeedbackSurveyOptions,
  type FeedbackSurveyState
} from './useFeedbackSurvey'
import css from './FeedbackSurvey.module.css'

const REPOSITORY_URL = 'https://github.com/DotHarness/dotcraft'
const RATINGS: FeedbackRating[] = ['bad', 'fine', 'good']
const MIN_VISIBLE_RATIO = 0.5

export function feedbackFollowUpUrl(rating: FeedbackRating, platform: string): string {
  if (rating === 'good') return REPOSITORY_URL
  const title = `Session feedback: ${rating === 'bad' ? 'Bad' : 'Fine'}`
  const body = `**Rating:** ${rating === 'bad' ? 'Bad' : 'Fine'}\n**OS:** ${platform}\n\n**What could be better?**\n\n`
  return `${REPOSITORY_URL}/issues/new?title=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`
}

interface FeedbackSurveyRowProps {
  state: FeedbackSurveyState
  onRate: (rating: FeedbackRating) => void
  onFollowUp: (rating: FeedbackRating) => void
  onDismiss: () => void
  rowRef?: Ref<HTMLDivElement>
}

export function FeedbackSurveyRow({ state, onRate, onFollowUp, onDismiss, rowRef }: FeedbackSurveyRowProps): JSX.Element {
  const t = useT()
  return (
    <div ref={rowRef} className={css.row}>
      <span className={css.text} role="status" aria-live="polite" aria-atomic="true">
        {t(state.phase === 'ask' ? 'feedbackSurvey.question' : 'feedbackSurvey.thanks')}
      </span>
      <div className={css.actions} role="group" aria-label={state.phase === 'ask' ? t('feedbackSurvey.rateLabel') : undefined}>
        {state.phase === 'ask'
          ? RATINGS.map((rating) => (
              <Button key={rating} variant="ghost" size="sm" onClick={() => onRate(rating)}>
                {t(`feedbackSurvey.rating.${rating}`)}
              </Button>
            ))
          : (
              <Button variant="ghost" size="sm" onClick={() => onFollowUp(state.rating)}>
                {t(state.rating === 'good' ? 'feedbackSurvey.star' : 'feedbackSurvey.tellUsMore')}
              </Button>
            )}
        <IconButton icon={<X size={14} aria-hidden="true" />} label={t('feedbackSurvey.dismiss')} size={24} radius={6} onClick={onDismiss} />
      </div>
    </div>
  )
}

interface FeedbackSurveyContextValue extends FeedbackSurveyHandle {
  scrollContainerRef?: RefObject<HTMLElement | null>
}

const FeedbackSurveyContext = createContext<FeedbackSurveyContextValue | null>(null)

interface FeedbackSurveyProviderProps {
  threadId: string | null
  scrollContainerRef?: RefObject<HTMLElement | null>
  options?: FeedbackSurveyOptions
  children: ReactNode
}

export function FeedbackSurveyProvider({ threadId, scrollContainerRef, options, children }: FeedbackSurveyProviderProps): JSX.Element {
  const { state, markSeen, rate, dismiss } = useFeedbackSurvey(threadId, options)
  const value = useMemo(
    () => ({ state, markSeen, rate, dismiss, scrollContainerRef }),
    [dismiss, markSeen, rate, scrollContainerRef, state]
  )
  return <FeedbackSurveyContext.Provider value={value}>{children}</FeedbackSurveyContext.Provider>
}

export function TurnFeedbackSurvey(): JSX.Element | null {
  const survey = useContext(FeedbackSurveyContext)
  const state = survey?.state ?? null
  const rowRef = useRef<HTMLDivElement | null>(null)
  const asking = state?.phase === 'ask'

  useEffect(() => {
    if (!asking || !survey) return undefined
    const node = rowRef.current
    if (!node) return undefined

    let done = false
    let inView = typeof IntersectionObserver === 'undefined'
    let observer: IntersectionObserver | null = null

    const finish = (): void => {
      if (done) return
      done = true
      observer?.disconnect()
      document.removeEventListener('visibilitychange', check)
      survey.markSeen()
    }

    const check = (): void => {
      if (inView && !document.hidden) finish()
    }

    document.addEventListener('visibilitychange', check)
    if (typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver(
        (entries) => {
          const entry = entries.at(-1)
          inView = Boolean(entry?.isIntersecting && entry.intersectionRatio >= MIN_VISIBLE_RATIO)
          check()
        },
        { root: survey.scrollContainerRef?.current ?? null, threshold: MIN_VISIBLE_RATIO }
      )
      observer.observe(node)
    } else {
      check()
    }

    return () => {
      observer?.disconnect()
      document.removeEventListener('visibilitychange', check)
    }
  }, [asking, survey])

  if (!survey || state === null) return null
  return (
    <FeedbackSurveyRow
      rowRef={rowRef}
      state={state}
      onRate={survey.rate}
      onFollowUp={(rating) => {
        void window.api.shell.openExternal(feedbackFollowUpUrl(rating, window.api.platform))
        survey.dismiss()
      }}
      onDismiss={survey.dismiss}
    />
  )
}

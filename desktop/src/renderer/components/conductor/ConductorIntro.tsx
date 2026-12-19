import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AvatarOutfitProvider } from '@dotcraft/avatar/react'
import { FolderPlus, Layers } from 'lucide-react'
import type { MessageKey } from '../../../shared/locales'
import { useLocale, useT } from '../../contexts/LocaleContext'
import { addToast } from '../../stores/toastStore'
import { prefersReducedMotion } from '../../utils/appearance'
import { DesktopPluginPersonalMascot } from '../desktopPlugins/DesktopPluginPersonalMascot'
import { CLEF } from './clef'
import { useIsAllProjectsConductorThread } from './conductorThread'
import { CONDUCTOR_OUTFIT } from './conductorOutfit'
import { openNewSpace } from './spaceDialogs'
import kickoffPrompt from './prompts/kickoff.md?raw'
import styles from './ConductorIntro.module.css'

const KICKOFF_PROMPT = kickoffPrompt.trimEnd()

const GREETINGS: readonly MessageKey[] = ['conductor.introGreetingHello', 'conductor.introGreetingAsk', 'conductor.introGreetingChat', 'conductor.introGreetingReport']
const MASCOT_SIZE = 112
const SCALE = 0.9
// Where the baton tip sits in the mascot's box, from the avatar's rig geometry.
const TIP = { x: 0.007, y: 0.39 }
const RISE_OFFSET = 10
const SPLIT_MS = 560

interface Geometry {
  width: number
  height: number
  originX: number
  originY: number
  tipX: number
  tipY: number
}

function Greeting(): JSX.Element {
  const t = useT()
  const [index, setIndex] = useState(0)
  useEffect(() => {
    const timer = window.setTimeout(() => setIndex((value) => (value + 1) % GREETINGS.length), index === 0 ? 2400 : 3200)
    return () => window.clearTimeout(timer)
  }, [index])
  return (
    <button type="button" className={styles.thought} aria-label={t('conductor.introNextGreeting')} onClick={() => setIndex((value) => (value + 1) % GREETINGS.length)}>
      <span key={index} className={styles.line}>{t(GREETINGS[index]!)}</span>
    </button>
  )
}

function Trace({ geometry }: { geometry: Geometry }): JSX.Element {
  const tipX = (geometry.tipX - geometry.originX) / SCALE
  const tipY = (geometry.tipY - geometry.originY) / SCALE
  const d = `M 70 150 ${CLEF} C 82 216, ${tipX + 30} ${tipY - 40}, ${tipX} ${tipY}`
  return (
    <svg className={styles.trace} viewBox={`0 0 ${geometry.width} ${geometry.height}`} aria-hidden="true">
      <g transform={`translate(${geometry.originX} ${geometry.originY}) scale(${SCALE})`}>
        <path className={styles.stroke} d={d} pathLength={1} />
        <circle className={styles.spark} r="5" style={{ offsetPath: `path('${d}')` }} />
      </g>
    </svg>
  )
}

function splitIntoCards(actions: HTMLElement, button: DOMRect, cards: HTMLElement[]): void {
  const timing: KeyframeAnimationOptions = { duration: SPLIT_MS, easing: 'cubic-bezier(0.4, 0, 0.2, 1)', fill: 'backwards' }
  actions.animate([{ height: `${button.height}px` }, { height: `${actions.offsetHeight}px` }], timing)
  const center = button.left + button.width / 2
  const radius = button.height / 2
  cards.forEach((card, index) => {
    const rect = card.getBoundingClientRect()
    const left = index === 0
    const shift = left ? center - rect.right : center - rect.left
    const outer = rect.width - button.width / 2
    const bottom = rect.height - button.height
    card.animate([
      {
        translate: `${shift}px 0`,
        clipPath: `inset(0 ${left ? 0 : outer}px ${bottom}px ${left ? outer : 0}px round ${left ? `${radius}px 0 0 ${radius}px` : `0 ${radius}px ${radius}px 0`})`,
        borderRadius: '0px',
        borderColor: 'transparent',
        backgroundColor: 'var(--text-primary)'
      },
      { translate: '0 0', clipPath: 'inset(0 0 0 0 round 12px 12px 12px 12px)', borderRadius: '12px', backgroundColor: 'transparent' }
    ], timing)
    for (const child of card.children) {
      child.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 240, delay: SPLIT_MS * 0.4, easing: 'ease-out', fill: 'backwards' })
    }
  })
}

export function ConductorIntro({ threadId, cover }: { threadId: string; cover: () => () => void }): JSX.Element | null {
  const t = useT()
  const [pressedButton, setPressedButton] = useState<DOMRect | null>(null)
  const choosing = pressedButton !== null
  const [starting, setStarting] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  const locale = useLocale()
  const conductor = useIsAllProjectsConductorThread(threadId)
  const open = !dismissed && conductor
  const rootRef = useRef<HTMLDivElement>(null)
  const mascotRef = useRef<HTMLSpanElement>(null)
  const actionsRef = useRef<HTMLDivElement>(null)
  const [geometry, setGeometry] = useState<Geometry | null>(null)
  const [greeting, setGreeting] = useState(false)

  useLayoutEffect(() => (open ? cover() : undefined), [open, cover])

  useLayoutEffect(() => {
    const root = rootRef.current?.getBoundingClientRect()
    const mascot = mascotRef.current?.getBoundingClientRect()
    if (!root || !mascot) return
    const tipX = mascot.left - root.left + TIP.x * mascot.width
    const tipY = mascot.top - root.top + TIP.y * mascot.height - RISE_OFFSET
    setGeometry({ width: root.width, height: root.height, originX: root.width / 2 + 10, originY: tipY - 210, tipX, tipY })
  }, [open])

  useEffect(() => {
    if (!open) return
    const wave = window.setTimeout(() => setGreeting(true), 2600)
    const settle = window.setTimeout(() => setGreeting(false), 4400)
    return () => { window.clearTimeout(wave); window.clearTimeout(settle) }
  }, [open])

  useLayoutEffect(() => {
    const actions = actionsRef.current
    if (!pressedButton || !actions) return
    const cards = [...actions.querySelectorAll('button')]
    cards[0]?.focus({ preventScroll: true })
    if (!prefersReducedMotion()) splitIntoCards(actions, pressedButton, cards)
  }, [pressedButton])

  if (!open) return null

  const start = (): void => {
    setStarting(true)
    window.api.appServer.sendRequest('turn/startOrEnqueue', {
      threadId,
      kickoff: true,
      input: [{ type: 'text', text: KICKOFF_PROMPT.replaceAll('{locale}', locale) }]
    }).then((result) => {
      if (!result.turn) setDismissed(true)
    }, (error: unknown) => {
      setDismissed(true)
      addToast(error instanceof Error ? error.message : String(error), 'error')
    })
  }

  return (
    <div ref={rootRef} className={styles.root}>
      {geometry && <Trace geometry={geometry} />}
      <div className={styles.content}>
        <div className={styles.figure}>
          <Greeting />
          <span className={styles.trail} aria-hidden="true" />
          <span ref={mascotRef} className={styles.mascot}>
            <AvatarOutfitProvider {...CONDUCTOR_OUTFIT}>
              <DesktopPluginPersonalMascot size={MASCOT_SIZE} greeting={greeting} />
            </AvatarOutfitProvider>
          </span>
        </div>
        <div className={styles.copy}>
          <div className={styles.copyStep} data-leaving={choosing || undefined} aria-hidden={choosing}>
            <h2 className={styles.title}>{t('conductor.introTitle')}</h2>
            <p className={styles.description}>{t('conductor.introDescription')}</p>
          </div>
          {choosing && (
            <div className={styles.copyStep} data-entering>
              <h2 className={styles.title}>{t('conductor.introScopeTitle')}</h2>
              <p className={styles.description}>{t('conductor.introScopeDescription')}</p>
            </div>
          )}
        </div>
        <div ref={actionsRef} className={styles.actions}>
          {choosing ? (
            <div className={styles.choices}>
              <button type="button" className={styles.choice} disabled={starting} onClick={start}>
                <Layers size={18} strokeWidth={1.8} aria-hidden />
                <span className={styles.choiceTitle}>{t('conductor.space.allProjects')}</span>
                <span className={styles.choiceDetail}>{t('conductor.introAllDetail')}</span>
              </button>
              <button type="button" className={styles.choice} disabled={starting} onClick={openNewSpace}>
                <FolderPlus size={18} strokeWidth={1.8} aria-hidden />
                <span className={styles.choiceTitle}>{t('conductor.introSpace')}</span>
                <span className={styles.choiceDetail}>{t('conductor.introSpaceDetail')}</span>
              </button>
            </div>
          ) : (
            <button type="button" className={styles.continue} onClick={(event) => setPressedButton(event.currentTarget.getBoundingClientRect())}>
              {t('conductor.introContinue')}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AvatarOutfitProvider } from '@dotcraft/avatar/react'
import { FolderPlus, Layers } from 'lucide-react'
import type { MessageKey } from '../../../shared/locales'
import { useLocale, useT } from '../../contexts/LocaleContext'
import { addToast } from '../../stores/toastStore'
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

export function ConductorIntro({ threadId, cover }: { threadId: string; cover: () => () => void }): JSX.Element | null {
  const t = useT()
  const [starting, setStarting] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  const locale = useLocale()
  const conductor = useIsAllProjectsConductorThread(threadId)
  const open = !dismissed && conductor
  const rootRef = useRef<HTMLDivElement>(null)
  const mascotRef = useRef<HTMLSpanElement>(null)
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

  if (!open) return null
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
        <h2 className={styles.title}>{t('conductor.introTitle')}</h2>
        <p className={styles.description}>{t('conductor.introDescription')}</p>
        <div className={styles.choices}>
          <button type="button" className={styles.choice} disabled={starting} data-testid="conductor-intro-all" onClick={() => {
            setStarting(true)
            const text = KICKOFF_PROMPT.replaceAll('{locale}', locale)
            window.api.appServer.sendRequest('turn/startOrEnqueue', {
              threadId,
              kickoff: true,
              input: [{ type: 'text', text }]
            }).then((result) => {
              if (!result.turn) setDismissed(true)
            }, (error: unknown) => {
              setDismissed(true)
              addToast(error instanceof Error ? error.message : String(error), 'error')
            })
          }}>
            <Layers size={18} strokeWidth={1.8} aria-hidden />
            <span className={styles.choiceTitle}>{t('conductor.space.allProjects')}</span>
            <span className={styles.choiceDetail}>{t('conductor.introAllDetail')}</span>
          </button>
          <button type="button" className={styles.choice} disabled={starting} data-testid="conductor-intro-space" onClick={openNewSpace}>
            <FolderPlus size={18} strokeWidth={1.8} aria-hidden />
            <span className={styles.choiceTitle}>{t('conductor.introSpace')}</span>
            <span className={styles.choiceDetail}>{t('conductor.introSpaceDetail')}</span>
          </button>
        </div>
      </div>
    </div>
  )
}

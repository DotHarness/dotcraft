import { useLayoutEffect, useRef, useState, type CSSProperties, type Ref } from 'react'
import {
  Island,
  IslandBadge,
  IslandButton,
  IslandChoices,
  IslandCountdown,
  IslandDetail,
  IslandHead,
  titleWhenCut,
  type IslandBodyContent,
} from '@dotcraft/island/react'
import { Dish, Eye, Pause, Resume } from './icons'
import { MachineList, MachineRobots, stackWidth } from './machines'
import type { IslandAction, IslandBounds, IslandMessage, IslandState } from './types'

export interface SatelliteIslandProps {
  state: IslandState
  onMessage: (message: IslandMessage) => void
  decisionRef?: Ref<HTMLButtonElement>
  defaultOpen?: boolean
}

const QUIET = new Set(['standby', 'paused', 'offline'])

function box(element: HTMLElement | null): IslandBounds | null {
  if (!element) return null
  const rect = element.getBoundingClientRect()
  return { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
}

export function SatelliteIsland({ state: incoming, onMessage, decisionRef, defaultOpen = false }: SatelliteIslandProps) {
  const [held, setHeld] = useState(incoming)
  if (incoming.visible && incoming !== held) setHeld(incoming)
  const state = incoming.visible ? incoming : held
  const leaving = !incoming.visible
  const [open, setOpen] = useState(defaultOpen)
  const [scrollTop, setScrollTop] = useState<number | null>(null)
  const pill = useRef<HTMLDivElement>(null)
  const { running, approval, reduceMotion } = state
  const quiet = QUIET.has(state.mode)
  const listed = open && !quiet && !approval
  const rows = listed && state.peers.length > 1
  const peerName = (id?: string) => state.peers.find((peer) => peer.id === id)?.name
  const name = approval?.title ?? peerName(running?.peerId) ?? state.label
  const asking = peerName(approval?.peerId) ?? ''
  const act = (action: IslandAction, peer?: string) => onMessage({ type: 'action', name: action, peer })

  // The window polls the cursor against this box to decide where clicks pass through.
  useLayoutEffect(() => {
    const report = () => onMessage({ type: 'bounds', pill: leaving ? null : box(pill.current) })
    report()
    const node = pill.current
    if (!node) return undefined
    const observer = new ResizeObserver(report)
    observer.observe(node)
    return () => observer.disconnect()
  })

  const body: IslandBodyContent | null = approval
    ? {
        key: `approval:${approval.title}:${approval.targetFull}`,
        node: (
          <IslandChoices
            label={approval.title}
            detail={<IslandDetail lead={approval.operation} full={approval.targetFull}>{approval.target}</IslandDetail>}
            note={approval.queued > 0 && <IslandBadge>+{approval.queued}</IslandBadge>}
            choices={[
              { id: 'deny', label: approval.deny },
              { id: 'allow', label: approval.allow, primary: true },
            ]}
            onChoose={(id) => act(id as IslandAction)}
            firstRef={decisionRef}
          />
        ),
      }
    : listed
      ? { key: 'machines', node: <MachineList state={state} onScroll={setScrollTop} onAction={act} /> }
      : null

  return (
    <div className="sat-top">
      <Island
        ref={pill}
        className="sat-island"
        theme={state.theme}
        reduceMotion={reduceMotion}
        body={body}
        leaving={leaving}
        aria-label={state.summary}
        style={{ '--sat-stack': quiet ? '0px' : `${stackWidth(state.peers.length)}px` } as CSSProperties}
        onPointerDown={() => onMessage({ type: 'press' })}
        onKeyDown={(event) => { if (event.key === 'Escape' && open) { event.preventDefault(); setOpen(false) } }}
      >
        <div className="sat-line" data-trailing={quiet ? undefined : approval ? 'countdown' : 'pause'}>
          <IslandHead open={open} onToggle={() => setOpen((value) => !value)} disabled={quiet || Boolean(approval)} expandLabel={state.expand} collapseLabel={state.collapse}>
            {quiet && <span className="sat-glyph"><Dish /></span>}
            <span className="sat-words" data-rows={rows || undefined}>
              <span className="sat-text" key={`${state.mode}:${running?.operation ?? ''}`}>
                {quiet
                  ? <span className="sat-quiet">{state.label}</span>
                  : <strong className="sat-name" onPointerEnter={titleWhenCut(name)}>{name}</strong>}
                {approval
                  ? <span className="sat-machine" onPointerEnter={titleWhenCut(asking)}>{asking}</span>
                  : running
                    ? <span className="sat-step"><span className={reduceMotion ? undefined : 'dci-live'}>{running.operation}</span></span>
                    : !quiet && state.since && <span className="sat-step sat-since" data-hidden={listed || undefined}>{state.since}</span>}
              </span>
              {!approval && running && running.concurrency > 0 && <IslandBadge>+{running.concurrency}</IslandBadge>}
              {state.watching && <span className="sat-eye" title={state.watchingLabel}><Eye /></span>}
            </span>
          </IslandHead>
          {!quiet && (approval
            ? <span className="sat-trailing"><IslandCountdown fraction={approval.fraction} label={approval.countdown} /></span>
            : (
                <IslandButton variant="icon" className="sat-trailing" aria-label={state.pause} title={state.pause} onClick={() => act('pause')}>
                  <Pause />
                </IslandButton>
              ))}
          {state.resume && (
            <IslandButton className="sat-resume" onClick={() => act('resume')}>
              <Resume />{state.resume}
            </IslandButton>
          )}
        </div>
        {!quiet && <MachineRobots state={state} listed={rows} scrollTop={scrollTop} />}
      </Island>
      <p className="sat-announce" role="status" aria-live="polite">{state.summary}</p>
    </div>
  )
}

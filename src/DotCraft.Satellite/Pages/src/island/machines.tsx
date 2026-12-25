import { useLayoutEffect, type CSSProperties } from 'react'
import type { AvatarPose } from '@dotcraft/avatar'
import { Avatar } from '@dotcraft/avatar/react'
import { IslandButton, titleWhenCut } from '@dotcraft/island/react'
import { Eye, Folder, Unplug } from './icons'
import type { IslandAction, IslandPeer, IslandState } from './types'

const LINE_HEIGHT = 44
const ROW_HEIGHT = 44
const ROBOT = 30
const ROBOT_BOX = ROBOT + 4
const ROBOT_INSET = 5
const ROW_INSET = 9
const STACK_STEP = 20

export const stackWidth = (count: number) => ROBOT_BOX + (count - 1) * STACK_STEP

function pose(state: IslandState, peerId: string): AvatarPose {
  if (state.approval?.peerId === peerId) return 'waiting'
  if (state.running?.peerId === peerId) return 'working'
  return 'idle'
}

export interface MachineRobotsProps {
  state: IslandState
  listed: boolean
  scrollTop: number | null
}

export function MachineRobots({ state, listed, scrollTop }: MachineRobotsProps) {
  const active = state.approval?.peerId ?? state.running?.peerId
  const stack = [...state.peers].sort((a, b) => Number(b.id === active) - Number(a.id === active))
  return (
    <span className="sat-robots" data-scrolled={(listed && scrollTop !== null) || undefined} aria-hidden="true">
      {state.peers.map((peer, row) => {
        const place = stack.indexOf(peer)
        const x = listed ? ROW_INSET : ROBOT_INSET + place * STACK_STEP
        const y = listed ? LINE_HEIGHT + row * ROW_HEIGHT - (scrollTop ?? 0) : 0
        const style = { zIndex: stack.length - place, translate: `${x}px ${y + ROBOT_INSET}px`, '--dci-robot': `${ROBOT}px` } as CSSProperties
        return (
          <span key={peer.id} className="dci-robot" data-hidden={(listed && y < LINE_HEIGHT - ROW_HEIGHT / 2) || undefined} style={style}>
            <Avatar name={peer.name} size={ROBOT} state={pose(state, peer.id)} motion={state.reduceMotion ? 'off' : 'on'} />
          </span>
        )
      })}
    </span>
  )
}

export interface MachineListProps {
  state: IslandState
  onScroll: (scrollTop: number | null) => void
  onAction: (action: IslandAction, peer: string) => void
}

export function MachineList({ state, onScroll, onAction }: MachineListProps) {
  const single = state.peers.length === 1
  useLayoutEffect(() => onScroll(null), [onScroll])
  return (
    <ul className="sat-peers" data-single={single || undefined} onScroll={(event) => onScroll(event.currentTarget.scrollTop)}>
      {state.peers.map((peer) => (
        <li key={peer.id}>
          <span className="sat-peer">
            {!single && <span className="sat-peer__name" onPointerEnter={titleWhenCut(peer.name)}>{peer.name}</span>}
            <MachineDetail state={state} peer={peer} />
          </span>
          <IslandButton variant="icon" aria-label={`${state.disconnect} · ${peer.name}`} title={state.disconnect} onClick={() => onAction('disconnect', peer.id)}><Unplug /></IslandButton>
          <IslandButton variant="icon" aria-label={`${state.openFolder} · ${peer.name}`} title={state.openFolder} disabled={!peer.canOpenFolder} onClick={() => onAction('openFolder', peer.id)}><Folder /></IslandButton>
        </li>
      ))}
    </ul>
  )
}

function MachineDetail({ state: { running, watchingLabel }, peer }: { state: IslandState; peer: IslandPeer }) {
  if (running?.peerId !== peer.id) return <span className="sat-peer__meta" onPointerEnter={titleWhenCut(peer.meta)}>{peer.meta}</span>
  return (
    <span className="sat-peer__running">
      <code className="sat-peer__meta" onPointerEnter={titleWhenCut(running.command, running.commandFull)}>{running.command}</code>
      {peer.watching && <span className="sat-eye" role="img" aria-label={watchingLabel} title={watchingLabel}><Eye /></span>}
    </span>
  )
}

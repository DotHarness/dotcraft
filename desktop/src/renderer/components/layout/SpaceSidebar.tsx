import type { CSSProperties, JSX } from 'react'
import { useT } from '../../contexts/LocaleContext'
import type { ActiveSpace } from '../../stores/spaceStore'
import { FollowingChats } from '../sidebar/FollowingChats'

export function SpaceSidebar({ active }: { active: ActiveSpace }): JSX.Element {
  const t = useT()
  return (
    <div style={containerStyle} data-testid="space-sidebar">
      <nav style={navStyle} aria-label={t('conductor.name')}>
        <FollowingChats parentThreadId={active.conductorThreadId} openThreadId={active.threadId} />
      </nav>
    </div>
  )
}

const containerStyle: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  flex: 1,
  minHeight: 0,
  paddingTop: '8px',
  overflow: 'hidden'
}

const navStyle: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  flex: 1,
  minHeight: 0,
  overflowY: 'auto',
  paddingBottom: '8px'
}

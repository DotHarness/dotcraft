import { useEffect, useState, type CSSProperties, type JSX, type MouseEvent as ReactMouseEvent } from 'react'
import { Plus } from 'lucide-react'
import { isAllProjectsConductor, type OwnedThreadRecord } from '../../../shared/ownedThreads'
import { useLocale, useT } from '../../contexts/LocaleContext'
import { useOwnedChannelMessages } from '../../stores/ownedChannelStore'
import { useThreadAcrossWorkspaces } from '../../stores/ownedThreadActivityStore'
import { openSpace, useActiveSpace } from '../../stores/spaceStore'
import { useUIStore } from '../../stores/uiStore'
import { formatActivityTime } from '../../utils/relativeTime'
import {
  CatalogCompactGrid,
  CatalogHoverButton,
  CatalogScrollArea,
  CatalogSearchBox,
  CatalogTopBar,
  styles as catalogStyles
} from '../catalog/CatalogSurface'
import { ThreadStatusIndicator } from '../sidebar/ThreadStatusIndicator'
import { Button } from '../ui/Button'
import { ContextMenu, type ContextMenuPosition } from '../ui/ContextMenu'
import { conductorMenuEntries } from './ConductorControls'
import { useConductors } from './conductorThread'
import { openNewSpace } from './spaceDialogs'
import { SpaceMarker } from './SpaceMarker'

const tile: CSSProperties = {
  flex: '0 0 auto',
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: 40,
  height: 40,
  borderRadius: 10,
  background: 'color-mix(in srgb, var(--text-primary) 6%, transparent)'
}
const text: CSSProperties = { minWidth: 0, flex: 1, display: 'flex', flexDirection: 'column' }

function show(record: OwnedThreadRecord, active: string | null): void {
  if (record.threadId === active) useUIStore.getState().setActiveMainView('conversation')
  else openSpace(record)
}

export function SpacesView(): JSX.Element {
  const t = useT()
  const conductors = useConductors()
  const active = useActiveSpace()
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000)
    return () => window.clearInterval(timer)
  }, [])
  const [query, setQuery] = useState('')
  const [menu, setMenu] = useState<{ record: OwnedThreadRecord; position: ContextMenuPosition } | null>(null)
  const spaces = conductors.filter((record) => !isAllProjectsConductor(record))
  const term = query.trim().toLocaleLowerCase()
  const shown = term ? spaces.filter((record) => record.title.toLocaleLowerCase().includes(term)) : spaces

  const openMenu = (record: OwnedThreadRecord) => (event: ReactMouseEvent) => {
    event.preventDefault()
    setMenu({ record, position: { x: event.clientX, y: event.clientY } })
  }

  const grid = (
    <CatalogCompactGrid>
      {shown.map((record) => (
        <Item
          key={record.threadId}
          icon={<SpaceMarker record={record} size={18} />}
          title={record.title}
          now={now}
          threadId={record.threadId}
          onClick={() => show(record, active)}
          onContextMenu={openMenu(record)}
        />
      ))}
    </CatalogCompactGrid>
  )

  return (
    <div style={catalogStyles.page} data-testid="spaces-view">
      <CatalogTopBar
        actions={(
          <Button variant="primary" size="toolbar" iconLeft={<Plus size={14} aria-hidden />} onClick={openNewSpace} data-testid="spaces-view-new">
            {t('conductor.space.new')}
          </Button>
        )}
      />
      <header style={catalogStyles.browseHeader}>
        <h1 style={catalogStyles.heroTitle}>{t('conductor.space.heroTitle')}</h1>
        <div style={catalogStyles.searchRow}>
          <CatalogSearchBox value={query} placeholder={t('conductor.space.search')} onChange={setQuery} />
        </div>
      </header>
      <CatalogScrollArea>
        {spaces.length === 0
          ? <p style={catalogStyles.emptyText}>{t('conductor.space.empty')}</p>
          : shown.length === 0
            ? <p style={catalogStyles.emptyText}>{t('conductor.space.noMatch')}</p>
            : grid}
      </CatalogScrollArea>
      {menu && (
        <ContextMenu
          position={menu.position}
          onClose={() => setMenu(null)}
          items={conductorMenuEntries(menu.record, t, () => setMenu(null))}
        />
      )}
    </div>
  )
}

function Item({ icon, title, now, threadId, onClick, onContextMenu }: {
  icon: JSX.Element
  title: string
  now: number
  threadId: string
  onClick: () => void
  onContextMenu: (event: ReactMouseEvent) => void
}): JSX.Element {
  const locale = useLocale()
  const thread = useThreadAcrossWorkspaces(threadId)
  const lastReply = useOwnedChannelMessages(threadId).at(-1)
  const activity = thread?.lastActiveAt ?? lastReply?.createdAt ?? thread?.createdAt
  return (
    <CatalogHoverButton type="button" baseStyle={catalogStyles.compactItem} onClick={onClick} onContextMenu={onContextMenu} data-testid="spaces-view-card">
      <span style={tile} aria-hidden="true">{icon}</span>
      <span style={text}>
        <span style={catalogStyles.rowTitleLine}><strong style={catalogStyles.rowTitle}>{title}</strong></span>
        {activity && <time style={catalogStyles.rowDesc} dateTime={activity}>{formatActivityTime(activity, now, locale)}</time>}
      </span>
      <ThreadStatusIndicator threadId={threadId} active={false} unreadVariant="count" includeLinkedChats />
    </CatalogHoverButton>
  )
}

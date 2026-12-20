import { useState, type MouseEvent as ReactMouseEvent } from 'react'
import { LayoutGrid } from 'lucide-react'
import { isAllProjectsConductor, type OwnedThreadRecord } from '../../../shared/ownedThreads'
import { useT } from '../../contexts/LocaleContext'
import { openSpace, useActiveSpace, useSpaceStore } from '../../stores/spaceStore'
import { conductorMenuEntries } from '../conductor/ConductorControls'
import { SpaceDetails } from '../conductor/SpaceDetails'
import { SpaceMarker } from '../conductor/SpaceMarker'
import { useArchivedSpaces, useConductors } from '../conductor/conductorThread'
import { useUIStore } from '../../stores/uiStore'
import { ContextMenu, type ContextMenuPosition } from '../ui/ContextMenu'
import { IconButton } from '../ui/IconButton'
import { SidebarEntryDetailsCard } from './SidebarEntryDetailsCard'
import { CollapsibleThreads, SidebarSectionHeader } from './SidebarSectionParts'
import { SIDEBAR_NAV_BORDER_INACTIVE, SIDEBAR_NAV_ICON_SLOT, SIDEBAR_NAV_LABEL, SIDEBAR_NAV_ROW_OUTER } from './sidebarNavRowStyles'
import { ThreadStatusIndicator } from './ThreadStatusIndicator'

export function SpacesSection(): JSX.Element | null {
  const t = useT()
  const spaces = useConductors().filter((record) => !isAllProjectsConductor(record))
  const archivedSpaces = useArchivedSpaces()
  const [collapsed, setCollapsed] = useState(false)
  const [menu, setMenu] = useState<{ record: OwnedThreadRecord; position: ContextMenuPosition } | null>(null)
  if (spaces.length === 0 && archivedSpaces.length === 0) return null
  const label = t('conductor.space.section')
  return (
    <div data-testid="sidebar-spaces">
      <SidebarSectionHeader
        label={label}
        toggleLabel={t('projectsRail.toggleSection', { section: label })}
        collapsed={collapsed}
        onToggle={() => setCollapsed(!collapsed)}
        actions={(
          <IconButton
            icon={<LayoutGrid size={14} aria-hidden />}
            label={t('conductor.space.all')}
            tooltipLabel={t('conductor.space.all')}
            size={24}
            radius={6}
            className="dc-thread-list-icon-button"
            onClick={() => useUIStore.getState().setActiveMainView('spaces')}
          />
        )}
      />
      <CollapsibleThreads collapsed={collapsed} marginTop={0}>
        {spaces.map((record) => (
          <SpaceRow
            key={record.threadId}
            record={record}
            menuOpen={menu !== null}
            onContextMenu={(event) => {
              event.preventDefault()
              setMenu({ record, position: { x: event.clientX, y: event.clientY } })
            }}
          />
        ))}
      </CollapsibleThreads>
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

function SpaceRow({ record, menuOpen, onContextMenu }: {
  record: OwnedThreadRecord
  menuOpen: boolean
  onContextMenu: (event: ReactMouseEvent) => void
}): JSX.Element {
  const activeSpace = useActiveSpace()
  const entering = useSpaceStore((state) => state.entering && state.target === record.threadId)
  const active = activeSpace === record.threadId || entering
  return (
    <SidebarEntryDetailsCard label={record.title} width={320} interactive disabled={menuOpen} content={<SpaceDetails record={record} />}>
      <button
        type="button"
        className="dotcraft-sidebar-nav-button dotcraft-sidebar-row-radius"
        data-testid="sidebar-space-row"
        data-nav-icon-host=""
        data-active={active ? 'true' : undefined}
        onClick={() => openSpace(record)}
        onContextMenu={onContextMenu}
        style={{ ...SIDEBAR_NAV_ROW_OUTER, ...SIDEBAR_NAV_BORDER_INACTIVE }}
      >
        <span style={SIDEBAR_NAV_ICON_SLOT}><SpaceMarker record={record} /></span>
        <span style={{ ...SIDEBAR_NAV_LABEL, flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{record.title}</span>
        {!active && (
          <span style={{ display: 'inline-flex', alignItems: 'center', flexShrink: 0, marginInlineEnd: 2 }}>
            <ThreadStatusIndicator threadId={record.threadId} active={false} unreadVariant="count" includeLinkedChats />
          </span>
        )}
      </button>
    </SidebarEntryDetailsCard>
  )
}

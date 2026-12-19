import { useState, type MouseEvent as ReactMouseEvent } from 'react'
import { PinOff } from 'lucide-react'
import type { DesktopPluginContributionIcon } from '@dotcraft/plugin'
import { useLocale, useT } from '../../contexts/LocaleContext'
import { prefetchCoreMainView } from '../../core/coreMainViewRoutes'
import { compareContribution, resolveDesktopPluginLabel, useDesktopPluginRegistry } from '../../plugins/desktopPluginRegistry'
import { useConnectionStore } from '../../stores/connectionStore'
import { useSidebarDestinationsStore } from '../../stores/sidebarDestinationsStore'
import { selectSpace, useActiveSpace, useSpaceStore } from '../../stores/spaceStore'
import { useUIStore } from '../../stores/uiStore'
import { conductorMenuEntries } from '../conductor/ConductorControls'
import { ConductorIcon } from '../conductor/ConductorIcon'
import { prewarmConductor } from '../conductor/conductorPrewarm'
import { findConductor, useConductor } from '../conductor/conductorThread'
import { resolveDesktopPluginIcon } from '../desktopPlugins/DesktopPluginIcon'
import { ContextMenu, type ContextMenuEntry, type ContextMenuPosition } from '../ui/ContextMenu'
import { SidebarNavIcon } from './SidebarNavIcon'
import { ThreadStatusIndicator } from './ThreadStatusIndicator'

export interface SidebarDestination {
  id: string
  label: string
  icon: JSX.Element
  status?: JSX.Element
  active: boolean
  testId: string
  select: () => void
  prefetch?: () => void
  conductor?: boolean
}

export const CONDUCTOR_DESTINATION_ID = 'conductor'
const PINNED_BY_DEFAULT = new Set<string>([CONDUCTOR_DESTINATION_ID, 'agents', 'skills'])

export function useSidebarDestinations(): { pinned: SidebarDestination[]; more: SidebarDestination[] } {
  const t = useT()
  const locale = useLocale()
  const activeMainView = useUIStore((s) => s.activeMainView)
  const setActiveMainView = useUIStore((s) => s.setActiveMainView)
  const automationsAvailable = useConnectionStore((s) => s.capabilities?.automations === true)
  const desktopMainViews = useDesktopPluginRegistry((s) => s.mainViews)
  const activeSpace = useActiveSpace()
  const enteringAllProjects = useSpaceStore((s) => s.entering && s.target === null)
  const conductor = useConductor()
  const conductorActive = (activeSpace !== null && activeSpace === conductor?.threadId) || enteringAllProjects
  const pins = useSidebarDestinationsStore((s) => s.pins)

  const core = (view: 'agents' | 'automations' | 'skills', label: string): SidebarDestination => ({
    id: view,
    label,
    icon: <SidebarNavIcon name={view} />,
    active: activeMainView === view,
    testId: `nav-${view}`,
    select: () => setActiveMainView(view),
    prefetch: () => prefetchCoreMainView(view)
  })

  const conductorDestination: SidebarDestination = {
    id: CONDUCTOR_DESTINATION_ID,
    label: t('conductor.name'),
    icon: <ConductorIcon size={16} strokeWidth={2} aria-hidden style={{ display: 'block' }} />,
    status: conductor && !conductorActive ? (
      <ThreadStatusIndicator
        threadId={conductor.threadId}
        active={false}
        unreadVariant="count"
        includeLinkedChats
      />
    ) : undefined,
    active: conductorActive,
    testId: 'nav-conductor',
    select: selectSpace,
    prefetch: prewarmConductor,
    conductor: true
  }

  const pluginEntries = desktopMainViews.map((entry) => ({
    ...entry,
    destination: {
      id: entry.viewKey,
      label: resolveDesktopPluginLabel(entry.label, locale),
      icon: <DesktopPluginIcon icon={entry.icon} />,
      active: activeMainView === entry.viewKey,
      testId: `nav-desktop-plugin-${entry.pluginId}-${entry.id}`,
      select: () => setActiveMainView(entry.viewKey)
    }
  })).sort(compareContribution)

  const destinations: SidebarDestination[] = [
    conductorDestination,
    ...pluginEntries.map((entry) => entry.destination),
    core('agents', t('sidebar.agents')),
    ...(automationsAvailable ? [core('automations', t('sidebar.automations'))] : []),
    core('skills', t('sidebar.skills'))
  ]

  const isPinned = (id: string): boolean => pins[id] ?? PINNED_BY_DEFAULT.has(id)
  return {
    pinned: destinations.filter((destination) => isPinned(destination.id)),
    more: destinations.filter((destination) => !isPinned(destination.id))
  }
}

export function useUnpinContextMenu(): {
  open: (event: ReactMouseEvent, destination: Pick<SidebarDestination, 'id' | 'conductor'>) => void
  menu: JSX.Element | null
} {
  const t = useT()
  const setPinned = useSidebarDestinationsStore((s) => s.setPinned)
  const [target, setTarget] = useState<{ id: string; conductor?: boolean; position: ContextMenuPosition } | null>(null)
  const conductorItems = target?.conductor ? conductorMenuEntries(findConductor(), t, () => setTarget(null)) : []

  const items: ContextMenuEntry[] = target
    ? [
        ...(conductorItems.length > 0 ? [...conductorItems, { type: 'separator' as const }] : []),
        {
          label: t('sidebar.unpinFromSidebar'),
          icon: <PinOff size={14} aria-hidden />,
          onClick: () => setPinned(target.id, false)
        }
      ]
    : []

  return {
    open: (event, destination) => {
      event.preventDefault()
      setTarget({
        id: destination.id,
        conductor: destination.conductor,
        position: { x: event.clientX, y: event.clientY }
      })
    },
    menu: target && (
      <ContextMenu
        position={target.position}
        onClose={() => setTarget(null)}
        items={items}
      />
    )
  }
}

export function DesktopPluginIcon({ icon }: { icon?: DesktopPluginContributionIcon | null }): JSX.Element {
  const Glyph = resolveDesktopPluginIcon(icon)
  return <Glyph size={16} strokeWidth={2} aria-hidden style={{ display: 'block' }} />
}

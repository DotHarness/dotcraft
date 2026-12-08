import type { CSSProperties } from 'react'
import { Bot, FilePlus2, FolderOpen, Globe, ListChecks, MessagesSquare } from 'lucide-react'
import { TerminalGlyph } from '../ui/TerminalGlyph'
import { ConductorIcon } from '../conductor/ConductorIcon'
import { useT } from '../../contexts/LocaleContext'
import { useHostFilesUnavailable } from '../../hooks/useHostFilesUnavailable'
import { ACTION_SHORTCUTS, type ShortcutSpec } from '../ui/shortcutKeys'
import type { AddTabMenuAction } from '../../../shared/addTabMenu'
import type { SystemDetailTab } from '../../stores/detailPanelStore'
import { NEW_TAB_SHORTCUT_USE_WINDOW_MS, type NewTabShortcuts } from '../../../shared/newTabShortcuts'

export interface AddTabItem {
  action: AddTabMenuAction
  label: string
  shortcut?: ShortcutSpec
  enabled: boolean
}

interface AddTabItemsOptions {
  canOpenWorkspaceTab: boolean
  systemTabsAvailable: boolean
  openSystemTabs: readonly SystemDetailTab[]
  canOpenBoard: boolean
  canOpenConductor: boolean
  canOpenSideChat: boolean
  remoteWorkspace: boolean
}

export function useAddTabItems({
  canOpenWorkspaceTab,
  systemTabsAvailable,
  openSystemTabs,
  canOpenBoard,
  canOpenConductor,
  canOpenSideChat,
  remoteWorkspace
}: AddTabItemsOptions): AddTabItem[] {
  const t = useT()
  const hostFilesUnavailable = useHostFilesUnavailable()
  const systemTab = (id: SystemDetailTab): boolean => systemTabsAvailable && !openSystemTabs.includes(id)

  const items: Array<AddTabItem | false> = [
    canOpenConductor && {
      action: 'newConductor',
      label: t('conductor.name'),
      enabled: true
    },
    {
      action: 'openFile',
      label: t('detailPanel.addTabOpenFile'),
      enabled: canOpenWorkspaceTab && !hostFilesUnavailable
    },
    canOpenSideChat && {
      action: 'newSideChat',
      label: t('detailPanel.addTabSideChat'),
      shortcut: ACTION_SHORTCUTS.newSideChat,
      enabled: true
    },
    {
      action: 'newBrowser',
      label: t('detailPanel.launcherBrowserTitle'),
      shortcut: ACTION_SHORTCUTS.newBrowserTab,
      enabled: canOpenWorkspaceTab
    },
    systemTab('changes') && {
      action: 'newChanges',
      label: t('detailPanel.tabChanges'),
      shortcut: ACTION_SHORTCUTS.viewChanges,
      enabled: true
    },
    systemTab('plan') && {
      action: 'newPlan',
      label: t('detailPanel.tabPlan'),
      shortcut: ACTION_SHORTCUTS.newPlan,
      enabled: true
    },
    systemTab('subagents') && {
      action: 'newSubagents',
      label: t('detailPanel.tabSubagents'),
      enabled: true
    },
    canOpenBoard && {
      action: 'newBoard',
      label: t('detailPanel.tabBoard'),
      enabled: true
    },
    {
      action: 'newTerminal',
      label: t('detailPanel.launcherTerminalTitle'),
      shortcut: ACTION_SHORTCUTS.newTerminalTab,
      enabled: canOpenWorkspaceTab && !remoteWorkspace
    }
  ]
  return items.filter((item): item is AddTabItem => item !== false)
}

const DEFAULT_TILE_ORDER: readonly AddTabMenuAction[] = ['newSideChat', 'newChanges', 'newTerminal', 'openFile']
const AUTO_TILE_COUNT = 4

export interface ShortcutArrangement {
  ordered: AddTabItem[]
  tiles: AddTabItem[]
  /** The pins, or the automatic picks while nothing is pinned. */
  pinned: ReadonlySet<AddTabMenuAction>
}

/**
 * Until the user pins, tiles are the four entries opened most this week, then the
 * default order, where Changes counts only while the latest turn changed files.
 * After that, tiles are exactly the pins in the user's order.
 */
export function arrangeShortcuts(
  items: readonly AddTabItem[],
  shortcuts: NewTabShortcuts,
  { hasChangedFiles, now }: { hasChangedFiles: boolean; now: number }
): ShortcutArrangement {
  const uses = new Map<AddTabMenuAction, number>()
  if (shortcuts.pins == null) {
    for (const use of shortcuts.uses) {
      if (use.at > now - NEW_TAB_SHORTCUT_USE_WINDOW_MS) uses.set(use.action, (uses.get(use.action) ?? 0) + 1)
    }
  }
  const rank = (item: AddTabItem): number => {
    if (item.action === 'newChanges' && !hasChangedFiles) return DEFAULT_TILE_ORDER.length + 1
    const index = DEFAULT_TILE_ORDER.indexOf(item.action)
    return index < 0 ? DEFAULT_TILE_ORDER.length : index
  }
  const byAction = new Map(items.map((item) => [item.action, item]))
  const ranked = items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => (uses.get(b.item.action) ?? 0) - (uses.get(a.item.action) ?? 0)
      || rank(a.item) - rank(b.item) || a.index - b.index)
    .map(({ item }) => item)
  const pinnedFirst = unique([...(shortcuts.pins ?? []).flatMap((action) => byAction.get(action) ?? []), ...ranked])
  const ordered = unique([...shortcuts.order.flatMap((action) => byAction.get(action) ?? []), ...pinnedFirst])
  if (shortcuts.pins != null) {
    const pinned = new Set(shortcuts.pins)
    return { ordered, tiles: ordered.filter((item) => item.enabled && pinned.has(item.action)), pinned }
  }
  const tiles = pinnedFirst.filter((item) => item.enabled).slice(0, AUTO_TILE_COUNT)
  return { ordered, tiles, pinned: new Set(tiles.map((item) => item.action)) }
}

export function rearrangeShortcuts(
  arrangement: ShortcutArrangement,
  change: { toggle: AddTabMenuAction } | { order: AddTabMenuAction[] }
): { pins: AddTabMenuAction[]; order: AddTabMenuAction[] } {
  const pinned = new Set(arrangement.pinned)
  const order = 'order' in change ? change.order : arrangement.ordered.map((item) => item.action)
  if ('toggle' in change) {
    if (pinned.has(change.toggle)) pinned.delete(change.toggle)
    else pinned.add(change.toggle)
  }
  return { pins: order.filter((action) => pinned.has(action)), order }
}

function unique(items: AddTabItem[]): AddTabItem[] {
  return [...new Map(items.map((item) => [item.action, item])).values()]
}

export function AddTabIcon({ action, size }: { action: AddTabMenuAction; size: number }): JSX.Element {
  const props = { size, strokeWidth: 2, 'aria-hidden': true, style: iconStyle }
  switch (action) {
    case 'openFile': return <FolderOpen {...props} />
    case 'newBrowser': return <Globe {...props} />
    case 'newChanges': return <FilePlus2 {...props} />
    case 'newPlan': return <ListChecks {...props} />
    case 'newSubagents': return <Bot {...props} />
    case 'newSideChat':
    case 'newBoard': return <MessagesSquare {...props} />
    case 'newTerminal': return <TerminalGlyph {...props} />
    case 'newConductor': return <ConductorIcon {...props} />
  }
}

const iconStyle: CSSProperties = { display: 'block', flexShrink: 0 }

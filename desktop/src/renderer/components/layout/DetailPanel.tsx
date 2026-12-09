import { useRef, useState, lazy, Suspense } from 'react'
import { useT } from '../../contexts/LocaleContext'
import type { SystemDetailTab } from '../../stores/detailPanelStore'
import { useDetailPanelPresentation } from '../../stores/detailPanelPresentation'
import { useDetailPanelStore } from '../../stores/detailPanelStore'
import { useConversationStore } from '../../stores/conversationStore'
import { useThreadStore } from '../../stores/threadStore'
import { useConnectionStore } from '../../stores/connectionStore'
import { latestTurnDiff, turnPatchTotals } from '../../stores/turnDiffs'
import { FilePlus2, FolderOpen, ListChecks, Plus, SquarePlus, Globe, MousePointer2, Bot, MessagesSquare, Workflow, CalendarClock, Maximize2, Minimize2, Link } from 'lucide-react'
import { TerminalGlyph } from '../ui/TerminalGlyph'
import { ChangesTab } from '../detail/ChangesTab'
import { PlanTab } from '../detail/PlanTab'
import { SubagentsTab } from '../detail/SubagentsTab'
import { BoardTab } from '../detail/BoardTab'
import { SourcesTab } from '../conversation/summary/SourcesTab'
import { ConductorIcon } from '../conductor/ConductorIcon'
import { ConductorTab } from '../conductor/ConductorTab'
import { useIsConductorThread } from '../conductor/conductorThread'
import { isSubAgentChildWorking, useSubAgentStore } from '../../stores/subAgentStore'
import { useSubAgentTaskActivity } from '../../stores/subAgentTaskActivity'
import { DetailPanelLauncher } from '../detail/DetailPanelLauncher'
import { useAddTabItems } from '../detail/addTabItems'
import { SidebarIcon } from '../ui/AppIcons'
import { FileTypeIcon } from '../ui/FileTypeIcon'
import { SideChatTabIcon } from '../sideChat/SideChatTabIcon'
import { useCanOpenSideChat } from '../../utils/sideChat'
import type { AddTabMenuAction } from '../../../shared/addTabMenu'
import { ACTION_SHORTCUTS } from '../ui/shortcutKeys'
import { performAddTabAction } from '../../utils/detailTabActions'
import { IconButton } from '../ui/IconButton'
import { ContextMenu, type ContextMenuPosition } from '../ui/ContextMenu'
import { DetailPanelTab } from './DetailPanelTab'
import { isPinnedDetailTab, useDetailPanelTabClose, type DetailTabRef } from './useDetailPanelTabClose'
import { useDetailTabMenuItems } from './detailTabMenu'
import { useTabStripOverflow } from './useTabStripOverflow'
import { useHostFilesUnavailable } from '../../hooks/useHostFilesUnavailable'

interface DetailPanelProps {
  workspacePath?: string
  remoteWorkspace?: boolean
}

function browserTabIcon(faviconDataUrl?: string): JSX.Element {
  if (faviconDataUrl) {
    return (
      <img
        src={faviconDataUrl}
        alt=""
        width={14}
        height={14}
        style={{ display: 'block', borderRadius: '2px', flexShrink: 0 }}
      />
    )
  }
  return <Globe size={14} strokeWidth={2} aria-hidden style={{ display: 'block' }} />
}

export function DetailPanel({
  workspacePath = '',
  remoteWorkspace = false
}: DetailPanelProps): JSX.Element {
  const t = useT()
  const hostFilesUnavailable = useHostFilesUnavailable()
  const {
    activeDetailTab,
    openSystemTabs,
    setActiveDetailTab,
    setActiveViewerTab,
    openNewTab,
    updateNewTabDraft,
    newTabFocusNonce,
    toggleDetailPanel,
    detailPanelFullView,
    detailPanelCompact,
    detailPanelVisible,
    toggleDetailPanelFullView
  } = { ...useDetailPanelPresentation(), ...useDetailPanelStore() }

  const currentThreadId = useDetailPanelStore((s) => s.currentThreadId)
  const viewerTabs = useDetailPanelStore((s) => s.getThreadState(s.currentThreadId ?? '').tabs)
  const activeThreadId = useThreadStore((s) => s.activeThreadId)

  const fileCount = useConversationStore((s) => turnPatchTotals(latestTurnDiff(s.turnDiffs, s.turns)?.files ?? []).files)
  const subagents = useSubAgentStore((s) => s.childrenByParent)
  useThreadStore((s) => s.runtimeSnapshots)
  useSubAgentTaskActivity()
  const runningSubagentCount = activeThreadId
    ? (subagents.get(activeThreadId) ?? []).filter(isSubAgentChildWorking).length : 0

  const sideChatAvailable = useCanOpenSideChat()
  const boardAvailable = useConnectionStore((state) => state.capabilities?.subAgentSessions === true)

  const systemTabsAvailable = activeThreadId != null
  const conductorAvailable = useIsConductorThread(activeThreadId)
  const canOpenBoard = systemTabsAvailable && boardAvailable && !openSystemTabs.includes('board')
  const canOpenConductor = conductorAvailable && !openSystemTabs.includes('conductor')
  const systemTabs = systemTabsAvailable ? openSystemTabs.filter((id) => id !== 'conductor' || conductorAvailable) : []
  const canOpenWorkspaceTab = Boolean(currentThreadId && workspacePath)
  const activeSystemId = activeDetailTab.kind === 'system' && systemTabs.includes(activeDetailTab.id) ? activeDetailTab.id : null
  const activeViewerId = activeDetailTab.kind === 'viewer' ? activeDetailTab.id : null
  const activeViewerTab = activeViewerId ? viewerTabs.find((tab) => tab.id === activeViewerId) ?? null : null

  const addTabItems = useAddTabItems({
    canOpenWorkspaceTab,
    systemTabsAvailable,
    openSystemTabs,
    canOpenBoard,
    canOpenConductor,
    canOpenSideChat: sideChatAvailable,
    remoteWorkspace
  })

  const tabScrollerRef = useRef<HTMLDivElement>(null)
  const activeTabKey = activeSystemId ? `system:${activeSystemId}` : activeViewerId ? `viewer:${activeViewerId}` : null
  const tabEdges = useTabStripOverflow(
    tabScrollerRef,
    activeTabKey,
    [...systemTabs, ...viewerTabs.map((tab) => tab.id)].join('|')
  )

  const tabClose = useDetailPanelTabClose()
  const { closeTab } = tabClose
  const [tabMenu, setTabMenu] = useState<{ ref: DetailTabRef; position: ContextMenuPosition } | null>(null)
  const tabMenuItems = useDetailTabMenuItems(tabClose, remoteWorkspace)

  const handleAddTabAction = (action: AddTabMenuAction | null, replaceTabId?: string): void => {
    if (!action) return
    if ((action === 'openFile' && hostFilesUnavailable) || (action === 'newTerminal' && remoteWorkspace)) {
      return
    }
    performAddTabAction(action, { workspacePath, t, replaceTabId })
  }

  const systemTabMeta: Record<SystemDetailTab, { label: string; icon: JSX.Element; badge?: number }> = {
    conductor: {
      label: t('conductor.name'),
      icon: <ConductorIcon size={16} strokeWidth={2} aria-hidden style={{ display: 'block' }} />
    },
    changes: {
      label: t('detailPanel.tabChanges'),
      icon: <FilePlus2 size={16} strokeWidth={2} aria-hidden style={{ display: 'block' }} />,
      badge: fileCount > 0 ? fileCount : undefined
    },
    plan: {
      label: t('detailPanel.tabPlan'),
      icon: <ListChecks size={16} strokeWidth={2} aria-hidden style={{ display: 'block' }} />
    },
    subagents: {
      label: t('detailPanel.tabSubagents'),
      icon: <Bot size={16} strokeWidth={2} aria-hidden style={{ display: 'block' }} />,
      badge: runningSubagentCount > 0 ? runningSubagentCount : undefined
    },
    board: {
      label: t('detailPanel.tabBoard'),
      icon: <MessagesSquare size={16} strokeWidth={2} aria-hidden style={{ display: 'block' }} />
    },
    sources: {
      label: t('summary.sources'),
      icon: <Link size={16} strokeWidth={2} aria-hidden />
    }
  }

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        background: 'transparent'
      }}
    >
      <div className="dotcraft-detail-panel-header">
        <div className="dotcraft-detail-panel-header__strip">
          <div
            ref={tabScrollerRef}
            className="dotcraft-detail-panel-tabs"
            role="tablist"
            data-overflow-start={tabEdges.start ? 'true' : undefined}
            data-overflow-end={tabEdges.end ? 'true' : undefined}
          >
            {systemTabs.map((id) => {
              const meta = systemTabMeta[id]
              return (
                <DetailPanelTab
                  key={id}
                  tabKey={`system:${id}`}
                  active={activeSystemId === id}
                  title={meta.label}
                  icon={meta.icon}
                  label={meta.label}
                  badge={meta.badge}
                  closeLabel={`${t('viewer.close')} ${meta.label}`}
                  onActivate={() => setActiveDetailTab(id)}
                  onClose={isPinnedDetailTab({ kind: 'system', id }) ? undefined : () => { void closeTab({ kind: 'system', id }) }}
                  onContextMenu={(position) => setTabMenu({ ref: { kind: 'system', id }, position })}
                />
              )
            })}

            {viewerTabs.map((tab) => {
              const automationActive = tab.kind === 'browser' && tab.automationActive === true
              const label = tab.kind === 'newTab' ? t('detailPanel.newTab') : tab.label
              const title = tab.kind === 'newTab'
                ? label
                : tab.kind === 'browser'
                  ? tab.currentUrl
                  : tab.kind === 'terminal'
                    ? tab.cwd
                    : tab.kind === 'file'
                      ? tab.absolutePath
                      : tab.label
              const icon = tab.kind === 'newTab'
                ? <SquarePlus size={14} strokeWidth={2} aria-hidden style={{ display: 'block' }} />
                : tab.kind === 'browser'
                  ? (automationActive
                      ? <MousePointer2 size={14} strokeWidth={2} aria-hidden style={{ display: 'block', color: 'var(--accent)' }} />
                      : browserTabIcon(tab.faviconDataUrl))
                  : tab.kind === 'terminal'
                    ? <TerminalGlyph size={14} strokeWidth={2} aria-hidden style={{ display: 'block' }} />
                    : tab.kind === 'workflow'
                      ? <Workflow size={14} strokeWidth={2} aria-hidden style={{ display: 'block' }} />
                    : tab.kind === 'automation'
                      ? <CalendarClock size={14} strokeWidth={2} aria-hidden style={{ display: 'block' }} />
                    : tab.kind === 'sideChat'
                      ? <SideChatTabIcon sideChatKey={tab.sideChatKey} />
                    : tab.kind === 'files'
                      ? <FolderOpen size={14} strokeWidth={2} aria-hidden style={{ display: 'block' }} />
                      : <FileTypeIcon path={tab.relativePath} size={14} />
              return (
                <DetailPanelTab
                  key={tab.id}
                  tabKey={`viewer:${tab.id}`}
                  className={automationActive ? 'dotcraft-automation-viewer-tab' : undefined}
                  active={activeViewerId === tab.id}
                  title={title}
                  icon={icon}
                  label={label}
                  closeLabel={`${t('viewer.close')} ${label}`}
                  onActivate={() => setActiveViewerTab(tab.id)}
                  onClose={() => { void closeTab({ kind: 'viewer', id: tab.id }) }}
                  onContextMenu={(position) => setTabMenu({ ref: { kind: 'viewer', id: tab.id }, position })}
                />
              )
            })}
          </div>

          <IconButton
            size={28}
            label={t('detailPanel.newTab')}
            tooltipLabel={t('detailPanel.newTab')}
            shortcut={ACTION_SHORTCUTS.newTab}
            tooltipPlacement="bottom"
            onClick={() => openNewTab(t('detailPanel.newTab'))}
            icon={<Plus size={16} aria-hidden style={{ display: 'block' }} />}
          />
        </div>

        {tabMenu && (
          <ContextMenu
            items={tabMenuItems(tabMenu.ref)}
            position={tabMenu.position}
            onClose={() => setTabMenu(null)}
          />
        )}

        <div className="dotcraft-detail-panel-header__actions">
          {!detailPanelCompact && (
            <IconButton
              size={28}
              active={detailPanelFullView}
              activeTone="neutral"
              label={t(detailPanelFullView ? 'detailPanel.exitFullView' : 'detailPanel.enterFullView')}
              tooltipLabel={t(detailPanelFullView ? 'detailPanel.exitFullView' : 'detailPanel.enterFullView')}
              shortcut={ACTION_SHORTCUTS.toggleDetailFullView}
              tooltipPlacement="bottom"
              tooltipWrapperStyle={{ alignSelf: 'center' }}
              onClick={toggleDetailPanelFullView}
              icon={detailPanelFullView
                ? <Minimize2 size={16} aria-hidden />
                : <Maximize2 size={16} aria-hidden />}
            />
          )}

          <IconButton
            size={28}
            label={t('detailPanel.closeAria')}
            tooltipLabel={t('detailPanel.closeAria')}
            shortcut={ACTION_SHORTCUTS.toggleDetailPanel}
            tooltipPlacement="bottom"
            tooltipWrapperStyle={{ alignSelf: 'center' }}
            onClick={toggleDetailPanel}
            icon={<SidebarIcon side="right" />}
          />
        </div>
      </div>

      {/* No border or shadow here: ThreePanel paints the vertical arm of the T
          divider after its clipped content surface. */}
      <div
        style={{
          flex: 1,
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column'
        }}
      >
        {activeViewerTab?.kind === 'newTab' && (
          <DetailPanelLauncher
            key={activeViewerTab.id}
            tabId={activeViewerTab.id}
            draft={activeViewerTab.draft ?? ''}
            onDraftChange={(draft) => { if (currentThreadId) updateNewTabDraft(currentThreadId, activeViewerTab.id, draft) }}
            focusNonce={newTabFocusNonce}
            items={addTabItems}
            hasChangedFiles={fileCount > 0}
            visible={detailPanelVisible}
            onAction={(action) => handleAddTabAction(action, activeViewerTab.id)}
          />
        )}
        {activeSystemId === 'conductor' && activeThreadId && <ConductorTab key={activeThreadId} parentThreadId={activeThreadId} />}
        {activeSystemId === 'changes' && <ChangesTab workspacePath={workspacePath} />}
        {activeSystemId === 'plan' && <PlanTab />}
        {activeSystemId === 'subagents' && <SubagentsTab />}
        {activeSystemId === 'board' && <BoardTab />}
        {activeSystemId === 'sources' && activeThreadId && (
          <SourcesTab key={activeThreadId} threadId={activeThreadId} workspacePath={workspacePath || null} />
        )}
        {detailPanelVisible && activeViewerTab && activeViewerTab.kind !== 'newTab' && (
          <ViewerTabContainer tabId={activeViewerTab.id} />
        )}
      </div>

    </div>
  )
}

const LazyViewerTab = lazy(() => import('../detail/ViewerTab').then((m) => ({ default: m.ViewerTab })))

function ViewerTabContainer({ tabId }: { tabId: string }): JSX.Element {
  return (
    <Suspense fallback={
      <div style={{ padding: '24px', color: 'var(--text-secondary)', fontSize: '13px' }}>
        Loading…
      </div>
    }>
      <LazyViewerTab tabId={tabId} />
    </Suspense>
  )
}

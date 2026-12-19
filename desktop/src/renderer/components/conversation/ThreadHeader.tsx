import { useState, useRef, useEffect, useLayoutEffect, useId } from 'react'
import { SpacesFeatureGuide } from '../featureGuides/SpacesFeatureGuide'
import type { DesktopPluginThreadSurfaceContext } from '@dotcraft/plugin'
import { Archive, ArrowRightLeft, ChevronDown, GitFork, Laptop, MessagesSquare, Pencil, Pin } from 'lucide-react'
import { useT } from '../../contexts/LocaleContext'
import { useConversationStore } from '../../stores/conversationStore'
import { writtenFileSummaries } from '../../stores/turnDiffs'
import { useConnectionStore } from '../../stores/connectionStore'
import { useSourceControlStore } from '../../stores/sourceControlStore'
import { useOwnedThread } from '../../stores/ownedThreadsStore'
import { conductorMenuEntries } from '../conductor/ConductorControls'
import { isAllProjectsConductor, isConductorRecord } from '../../../shared/ownedThreads'
import { useThreadStore } from '../../stores/threadStore'
import { useWorkspaceProjectsStore } from '../../stores/workspaceProjectsStore'
import { addToast, useToastStore } from '../../stores/toastStore'
import { CommitDialog } from '../detail/CommitDialog'
import { toRelativePath } from '../detail/diff/diffRows'
import { PerforcePrepareDialog } from '../detail/PerforcePrepareDialog'
import { CommitIcon } from '../ui/AppIcons'
import { usePerforceChangelistStore, type PerforceChangelistEntry } from '../../stores/perforceChangelistStore'
import { useDetailPanelPresentation } from '../../stores/detailPanelPresentation'
import { useUIStore } from '../../stores/uiStore'
import { toContextMenuEntry } from '../desktopPlugins/DesktopPluginMenu'
import { DesktopPluginSurface } from '../desktopPlugins/DesktopPluginSurface'
import { resolveDesktopPluginThreadMenuItems, useDesktopPluginRegistry } from '../../plugins/desktopPluginRegistry'
import { ContextMenu, type ContextMenuEntry, type ContextMenuPosition } from '../ui/ContextMenu'
import { Input } from '../ui/Input'
import { ACTION_SHORTCUTS } from '../ui/shortcutKeys'
import { isSubAgentThread } from '../../utils/subAgentThreads'
import { canForkThread, canForkWorktree, runThreadFork } from '../../utils/threadFork'
import { openSideChat, useCanOpenSideChat } from '../../utils/sideChat'
import { archiveThreadWithUndo } from '../../utils/threadArchive'
import { buildOpenInSubmenu, resolveProjectOpenFolders, useOpenTargets } from '../../utils/openTargets'
import { isDefaultChatWorkspacePathCandidate } from '../../../shared/defaultChatWorkspace'
import { SummaryHeaderAction } from './summary/SummaryHeaderAction'
import styles from './ThreadHeader.module.css'

interface ThreadHeaderProps {
  threadName: string
  threadId: string
  workspacePath: string
  projectWorkspacePath?: string
  remoteWorkspace?: boolean
  pluginSurfaceContext?: DesktopPluginThreadSurfaceContext | null
}

interface TitleMenuState {
  position: ContextMenuPosition
  keyboard: boolean
}

export function ThreadHeader({
  threadName,
  threadId,
  workspacePath,
  projectWorkspacePath,
  remoteWorkspace = false,
  pluginSurfaceContext = null
}: ThreadHeaderProps): JSX.Element {
  const t = useT()
  const [commitOpen, setCommitOpen] = useState(false)
  const [prepareOpen, setPrepareOpen] = useState(false)
  const [menuState, setMenuState] = useState<TitleMenuState | null>(null)
  const [renaming, setRenaming] = useState(false)
  const [renameValue, setRenameValue] = useState(threadName)
  const renameInputRef = useRef<HTMLInputElement>(null)
  const titleButtonRef = useRef<HTMLButtonElement>(null)
  const titleTextRef = useRef<HTMLSpanElement>(null)
  const [titleOverflowing, setTitleOverflowing] = useState(false)
  const renameSettledRef = useRef(false)
  const hasWrittenFiles = useConversationStore((s) => writtenFileSummaries(s.turnDiffs).length > 0)
  const ownedThread = useOwnedThread(threadId)
  const { detailPanelVisible, detailPanelCompact } = useDetailPanelPresentation()
  const responsiveLayout = useUIStore((s) => s.responsiveLayout)
  const reservePanelToggle = !detailPanelVisible && (responsiveLayout === 'full' || detailPanelCompact)
  const threadMenuResolvers = useDesktopPluginRegistry((s) => s.threadMenuResolvers)
  const activeThread = useThreadStore((s) => s.activeThread)
  const pinnedThreadIds = useThreadStore((s) => s.pinnedThreadIds)
  const togglePinnedThread = useThreadStore((s) => s.togglePinnedThread)
  const projects = useWorkspaceProjectsStore((s) => s.projects)
  const capabilities = useConnectionStore((s) => s.capabilities)
  const sourceControlEnabled = capabilities?.sourceControlManagement === true
  const ensureSourceControl = useSourceControlStore((s) => s.ensure)
  const sourceControlProvider = useSourceControlStore((s) =>
    s.workspacePath === workspacePath ? s.effectiveProvider : null
  )
  const perforceChangelistAvailable = useSourceControlStore((s) =>
    s.workspacePath === workspacePath ? s.perforceChangelist === true : false
  )
  const threadSourceControlProvider = typeof activeThread?.metadata?.['sourceControl.provider'] === 'string'
    ? activeThread.metadata['sourceControl.provider']
    : null
  const isPerforceWorkspace = sourceControlProvider === 'perforce'
    || (sourceControlProvider == null && threadSourceControlProvider === 'perforce')
  const canPreparePerforce = sourceControlProvider === 'perforce' && perforceChangelistAvailable
  const metadataChangelist = typeof activeThread?.metadata?.['sourceControl.perforce.changelist'] === 'string'
    ? activeThread.metadata['sourceControl.perforce.changelist']
    : 'default'
  const changelistState = usePerforceChangelistStore((s) => s.byThreadId[threadId])
  const changelistSnapshot = changelistState?.snapshot ?? null
  const selectedChangelist = changelistSnapshot?.target?.changelist ?? metadataChangelist
  const prepareChangelists: PerforceChangelistEntry[] = changelistSnapshot?.changelists.length
    ? changelistSnapshot.changelists
    : [
        { id: 'default', isDefault: true, description: '', user: '', client: '', status: 'pending' },
        ...(selectedChangelist !== 'default'
          ? [{ id: selectedChangelist, isDefault: false, description: '', user: '', client: '', status: 'pending' }]
          : [])
      ]

  useEffect(() => {
    ensureSourceControl(workspacePath, sourceControlEnabled)
  }, [ensureSourceControl, workspacePath, sourceControlEnabled])

  useEffect(() => {
    if (!canPreparePerforce) return
    void usePerforceChangelistStore.getState().ensure(threadId)
  }, [canPreparePerforce, threadId])

  const canRename = !ownedThread
  const activeThreadIsSubAgent = activeThread ? isSubAgentThread(activeThread) : false
  const pinned = pinnedThreadIds.includes(threadId)
  const canFork = canForkThread(capabilities)
  const sideChatAvailable = useCanOpenSideChat()
  const chatThread = isDefaultChatWorkspacePathCandidate(activeThread?.workspacePath)
  const canForkIntoWorktree = canForkWorktree(capabilities) && !remoteWorkspace && !chatThread

  const openTargets = useOpenTargets(workspacePath, !remoteWorkspace)
  const openFolders = resolveProjectOpenFolders({
    effectiveWorkspacePath: workspacePath,
    projectWorkspacePath: projectWorkspacePath ?? activeThread?.workspacePath,
    projects
  })
  const newWindowWorkspacePath = (projectWorkspacePath ?? activeThread?.workspacePath ?? workspacePath).trim()
  const canOpenInNewWindow = !remoteWorkspace && Boolean(newWindowWorkspacePath)

  useEffect(() => {
    if (!renaming) setRenameValue(threadName)
  }, [threadName, renaming])

  useEffect(() => {
    if (renaming) {
      renameInputRef.current?.focus()
      renameInputRef.current?.select()
    }
  }, [renaming])

  useLayoutEffect(() => {
    const el = titleTextRef.current
    if (!el || renaming) {
      setTitleOverflowing(false)
      return
    }
    const measure = (): void => setTitleOverflowing(el.scrollWidth > el.clientWidth + 1)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [threadName, renaming, ownedThread])

  function closeMenu(): void {
    setMenuState(null)
  }

  function openMenuFromTrigger(keyboard: boolean): void {
    if (menuState) {
      setMenuState(null)
      return
    }
    const rect = titleButtonRef.current?.getBoundingClientRect()
    if (!rect) return
    if (!remoteWorkspace) void openTargets.refresh()
    setMenuState({ position: { x: rect.left, y: rect.bottom + 4 }, keyboard })
  }

  function handleTitleContextMenu(event: React.MouseEvent<HTMLButtonElement>): void {
    event.preventDefault()
    if (!remoteWorkspace) void openTargets.refresh()
    setMenuState({ position: { x: event.clientX, y: event.clientY }, keyboard: false })
  }

  function startRename(): void {
    renameSettledRef.current = false
    setMenuState(null)
    setRenameValue(threadName)
    setRenaming(true)
  }

  async function commitRename(restoreFocus = false): Promise<void> {
    if (renameSettledRef.current) return
    renameSettledRef.current = true
    const newName = renameValue.trim()
    setRenaming(false)
    if (restoreFocus) {
      requestAnimationFrame(() => titleButtonRef.current?.focus())
    }
    if (!newName || newName === threadName) return
    useThreadStore.getState().renameThread(threadId, newName)
    try {
      await window.api.appServer.sendRequest('thread/rename', {
        threadId,
        displayName: newName
      })
    } catch {
      useThreadStore.getState().renameThread(threadId, threadName)
    }
  }

  function cancelRename(restoreFocus = false): void {
    renameSettledRef.current = true
    setRenaming(false)
    setRenameValue(threadName)
    if (restoreFocus) {
      requestAnimationFrame(() => titleButtonRef.current?.focus())
    }
  }

  function handleRenameKeyDown(e: React.KeyboardEvent<HTMLInputElement>): void {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return
    if (e.key === 'Enter') {
      e.preventDefault()
      void commitRename(true)
    }
    if (e.key === 'Escape') {
      e.preventDefault()
      cancelRename(true)
    }
  }

  async function archiveThread(): Promise<void> {
    closeMenu()
    await archiveThreadWithUndo({ threadId, t })
  }

  function forkThread(mode: 'local' | 'worktree'): void {
    closeMenu()
    void runThreadFork({ threadId, mode, t })
  }

  async function runCommit(message: string): Promise<void> {
    if (isPerforceWorkspace) {
      return
    }
    if (remoteWorkspace) {
      addToast(t('threadHeader.remoteLocalGitUnavailable'), 'warning')
      return
    }
    const files = writtenFileSummaries(useConversationStore.getState().turnDiffs)
    if (files.length === 0) return

    addToast(t('commit.committing'), 'info', 60_000)
    const committingId = useToastStore.getState().toasts.at(-1)?.id
    const clearCommitting = (): void => {
      if (committingId) useToastStore.getState().removeToast(committingId)
    }

    let finalMessage = message
    try {
      if (!finalMessage) {
        const isConnected = useConnectionStore.getState().status === 'connected'
        if (!isConnected) {
          clearCommitting()
          addToast(t('commit.generateTitle.disconnected'), 'error')
          return
        }
        const paths = files.map((f) => toRelativePath(f.filePath, workspacePath))
        const result = (await window.api.appServer.sendRequest(
          'workspace/commitMessage/suggest',
          { threadId, paths },
          120_000
        )) as { message?: string }
        if (!result?.message?.trim()) {
          clearCommitting()
          addToast(t('commit.error.emptyServer'), 'error')
          return
        }
        finalMessage = result.message.trim()
      }

      await window.api.git.commit(workspacePath, files.map((f) => f.filePath), finalMessage)
      clearCommitting()
      addToast(t('commit.toast.done', { line: finalMessage.split('\n')[0] }), 'success')
    } catch (err) {
      clearCommitting()
      addToast(t('commit.toast.failed', { error: err instanceof Error ? err.message : String(err) }), 'error')
    }
  }

  async function runPrepareChangelist(description: string, target: string): Promise<void> {
    if (!canPreparePerforce) {
      addToast(t('perforcePrepare.toast.offline'), 'warning')
      return
    }
    const files = writtenFileSummaries(useConversationStore.getState().turnDiffs)
    if (files.length === 0) return

    addToast(t('perforcePrepare.preparing'), 'info', 60_000)
    const preparingId = useToastStore.getState().toasts.at(-1)?.id
    const clearPreparing = (): void => {
      if (preparingId) useToastStore.getState().removeToast(preparingId)
    }

    try {
      const paths = files.map((f) => toRelativePath(f.filePath, workspacePath))
      let finalDescription = description
      const prepareTarget = target.trim() || selectedChangelist
      if (!finalDescription) {
        const isConnected = useConnectionStore.getState().status === 'connected'
        if (!isConnected) {
          clearPreparing()
          addToast(t('commit.generateTitle.disconnected'), 'error')
          return
        }
        const suggest = await window.api.appServer.sendRequest(
          'workspace/commitMessage/suggest',
          { threadId, paths, provider: 'perforce' },
          120_000
        ) as { message?: string }
        if (!suggest?.message?.trim()) {
          clearPreparing()
          addToast(t('commit.error.emptyServer'), 'error')
          return
        }
        finalDescription = suggest.message.trim()
      }

      const result = await window.api.appServer.sendRequest(
        'sourceControl/changelist/prepare',
        {
          threadId,
          description: finalDescription,
          paths,
          target: prepareTarget
        },
        60_000
      ) as {
        status?: string
        changelist?: string
        movedPaths?: string[]
        skippedPaths?: string[]
        warnings?: Array<{ code?: string, fallbackText?: string }>
        errors?: Array<{ code?: string, fallbackText?: string }>
      }
      clearPreparing()
      if (result.status === 'error') {
        const message = result.errors?.[0]?.fallbackText || t('perforcePrepare.toast.failedUnknown')
        addToast(t('perforcePrepare.toast.failed', { error: message }), 'error')
        return
      }
      await usePerforceChangelistStore.getState().ensure(threadId, { force: true })
      const warning = result.warnings?.[0]?.fallbackText
      addToast(
        warning
          ? t('perforcePrepare.toast.doneWithWarning', { changelist: result.changelist ?? prepareTarget, warning })
          : t('perforcePrepare.toast.done', { changelist: result.changelist ?? prepareTarget }),
        warning ? 'warning' : 'success'
      )
    } catch (err) {
      clearPreparing()
      addToast(t('perforcePrepare.toast.failed', { error: err instanceof Error ? err.message : String(err) }), 'error')
    }
  }

  const commitDisabledReason = isPerforceWorkspace
    ? (!canPreparePerforce
        ? t('threadHeader.prepareChangelistUnavailableTitle')
        : !hasWrittenFiles
          ? t('threadHeader.noPrepareChangelistTitle')
          : undefined)
    : remoteWorkspace
      ? t('threadHeader.remoteLocalGitUnavailable')
      : !hasWrittenFiles
        ? t('threadHeader.noCommitTitle')
        : undefined
  const showOpenIn = !remoteWorkspace && (openFolders.length > 0 || canOpenInNewWindow)
  const threadMenuContext: DesktopPluginThreadSurfaceContext = pluginSurfaceContext ?? {
    workspacePath: workspacePath || null,
    threadId,
    busy: false
  }
  const pluginMenuItems: ContextMenuEntry[] = resolveDesktopPluginThreadMenuItems(threadMenuResolvers, threadMenuContext)
    .map((entry) => toContextMenuEntry(entry, closeMenu))
  const conductorRecord = ownedThread && isConductorRecord(ownedThread) ? ownedThread : null
  const ownedMenuItems = ownedThread ? conductorMenuEntries(conductorRecord, t, closeMenu) : []
  const titleName = conductorRecord && !isAllProjectsConductor(conductorRecord) ? conductorRecord.title : threadName
  const titleAnchor = `--dc-thread-title-${useId().replace(/:/g, '')}`
  const spacesGuide = conductorRecord !== null && isAllProjectsConductor(conductorRecord)
  const menuItems: ContextMenuEntry[] = ownedThread
    ? [...ownedMenuItems, ...pluginMenuItems]
    : [
    ...(showOpenIn
      ? [buildOpenInSubmenu({
          view: openTargets,
          projectRoot: workspacePath,
          projectRoots: openFolders,
          onOpenInNewWindow: canOpenInNewWindow
            ? () => {
                void window.api.workspace.openNewWindow({
                  workspacePath: newWindowWorkspacePath,
                  threadId
                })
              }
            : undefined,
          t,
          onPicked: closeMenu
        })]
      : []),
    ...(!chatThread
      ? [{
          label: isPerforceWorkspace ? t('threadHeader.prepareChangelist') : t('threadHeader.commit'),
          icon: <CommitIcon size={14} />,
          title: commitDisabledReason,
          disabled: commitDisabledReason != null,
          onClick: () => {
            closeMenu()
            if (isPerforceWorkspace) setPrepareOpen(true)
            else setCommitOpen(true)
          }
        }]
      : []),
    ...(showOpenIn || !chatThread ? [{ type: 'separator' as const }] : []),
    ...(!activeThreadIsSubAgent
      ? [{
          label: pinned ? t('threadEntry.unpin') : t('threadEntry.pin'),
          icon: <Pin size={14} aria-hidden />,
          onClick: () => togglePinnedThread(threadId)
        }]
      : []),
    {
      label: t('threadEntry.rename'),
      icon: <Pencil size={14} aria-hidden />,
      onClick: startRename
    },
    ...(!activeThreadIsSubAgent
      ? [{
          label: t('threadEntry.archive'),
          icon: <Archive size={14} aria-hidden />,
          onClick: () => { void archiveThread() }
        }]
      : []),
    ...((!activeThreadIsSubAgent && canFork) || sideChatAvailable ? [{ type: 'separator' as const }] : []),
    ...(sideChatAvailable
      ? [{
          label: t('sideChat.new'),
          icon: <MessagesSquare size={14} aria-hidden />,
          shortcut: ACTION_SHORTCUTS.newSideChat,
          onClick: () => {
            closeMenu()
            void openSideChat(threadId, t)
          }
        }]
      : []),
    ...(!activeThreadIsSubAgent && canFork
      ? [
          {
            label: t('fork.menu'),
            icon: <GitFork size={14} aria-hidden />,
            onClick: () => {},
            submenu: [
              {
                label: t('fork.intoLocal'),
                icon: <Laptop size={14} aria-hidden />,
                onClick: () => forkThread('local')
              },
              ...(canForkIntoWorktree
                ? [{
                    label: t('fork.intoWorktree'),
                    icon: <ArrowRightLeft size={14} aria-hidden />,
                    onClick: () => forkThread('worktree')
                  }]
                : [])
            ]
          }
        ]
      : []),
    ...(pluginMenuItems.length > 0 ? [{ type: 'separator' as const }, ...pluginMenuItems] : [])
  ]

  return (
    <>
      <div className={styles.header} data-reserve-panel-toggle={reservePanelToggle ? 'true' : undefined}>
        {renaming ? (
          <div className={styles.titleCluster}>
            <Input
              ref={renameInputRef}
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              onKeyDown={handleRenameKeyDown}
              onBlur={() => { void commitRename(false) }}
              aria-label={t('threadHeader.renameAria')}
              className={styles.renameInput}
            />
          </div>
        ) : (
          <div className={styles.titleCluster}>
            <h1 className={menuItems.length > 0 ? `${styles.heading} ${styles.headingWithTrigger}` : styles.heading}>
              {menuItems.length > 0 ? (
                <>
                <button
                  ref={titleButtonRef}
                  type="button"
                  className={styles.titleTrigger}
                  style={spacesGuide ? { anchorName: titleAnchor } : undefined}
                  title={titleOverflowing ? titleName : undefined}
                  aria-label={t('threadHeader.titleMenuAria', { title: titleName })}
                  aria-haspopup="menu"
                  aria-expanded={menuState != null}
                  onClick={(event) => {
                    if (canRename && event.detail > 1) return
                    openMenuFromTrigger(event.detail === 0)
                  }}
                  onDoubleClick={
                    canRename
                      ? (event) => {
                          event.preventDefault()
                          startRename()
                        }
                      : undefined
                  }
                  onContextMenu={handleTitleContextMenu}
                >
                  <span ref={titleTextRef} className={styles.titleText}>{titleName}</span>
                  <ChevronDown size={14} className={styles.chevron} aria-hidden="true" />
                </button>
                {spacesGuide && <SpacesFeatureGuide threadId={threadId} anchorName={titleAnchor} />}
                </>
              ) : (
                <span
                  ref={titleTextRef}
                  className={styles.staticTitle}
                  title={titleOverflowing ? titleName : undefined}
                  onDoubleClick={canRename ? startRename : undefined}
                >
                  {threadName}
                </span>
              )}
            </h1>
          </div>
        )}

        {pluginSurfaceContext && (
          <DesktopPluginSurface name="thread.header.actions" context={pluginSurfaceContext} />
        )}
        {pluginSurfaceContext && <SummaryHeaderAction context={pluginSurfaceContext} />}
      </div>

      {commitOpen && (
        <CommitDialog
          workspacePath={workspacePath}
          onCommit={(message) => {
            void runCommit(message)
          }}
          onClose={() => setCommitOpen(false)}
        />
      )}
      {prepareOpen && (
        <PerforcePrepareDialog
          workspacePath={workspacePath}
          changelist={selectedChangelist}
          changelists={prepareChangelists}
          onPrepare={(description, target) => {
            void runPrepareChangelist(description, target)
          }}
          onClose={() => setPrepareOpen(false)}
        />
      )}
      {menuState && (
        <ContextMenu
          position={menuState.position}
          onClose={closeMenu}
          items={menuItems}
          width={236}
          autoFocus={menuState.keyboard}
          ignoreOutsidePress={(event) => Boolean(titleButtonRef.current?.contains(event.target as Node))}
        />
      )}
    </>
  )
}

import { useState, useRef, useEffect } from 'react'
import type { DesktopPluginThreadSurfaceContext } from '@dotcraft/plugin'
import { Archive, ArrowRightLeft, ChevronRight, GitFork, Laptop, ListTree, MessagesSquare, Pencil, Pin } from 'lucide-react'
import { useT } from '../../contexts/LocaleContext'
import { useConversationStore } from '../../stores/conversationStore'
import { writtenFileSummaries } from '../../stores/turnDiffs'
import { useConnectionStore } from '../../stores/connectionStore'
import { useSourceControlStore } from '../../stores/sourceControlStore'
import { useOwnedThread } from '../../stores/ownedThreadsStore'
import { conductorMenuEntries } from '../conductor/ConductorControls'
import { isConductorRecord } from '../conductor/conductorThread'
import { useChatStepsStore } from '../../stores/chatStepsStore'
import { useThreadStore } from '../../stores/threadStore'
import { addToast, useToastStore } from '../../stores/toastStore'
import { CommitDialog } from '../detail/CommitDialog'
import { toRelativePath } from '../detail/diff/diffRows'
import { PerforcePrepareDialog } from '../detail/PerforcePrepareDialog'
import { CommitIcon } from '../ui/AppIcons'
import { usePerforceChangelistStore, type PerforceChangelistEntry } from '../../stores/perforceChangelistStore'
import { DetailPanelToggleButton } from './DetailPanelToggleButton'
import { toContextMenuEntry } from '../desktopPlugins/DesktopPluginMenu'
import { DesktopPluginSurface } from '../desktopPlugins/DesktopPluginSurface'
import { resolveDesktopPluginThreadMenuItems, useDesktopPluginRegistry } from '../../plugins/desktopPluginRegistry'
import { isFollowedChatLocation, openSpaceHome, useActiveSpace } from '../../stores/spaceStore'
import { ActionTooltip } from '../ui/ActionTooltip'
import { ContextMenu, type ContextMenuEntry, type ContextMenuPosition } from '../ui/ContextMenu'
import { MoreActionsButton } from '../ui/MoreActionsButton'
import { Input } from '../ui/Input'
import { isSubAgentThread } from '../../utils/subAgentThreads'
import { canForkThread, canForkWorktree, runThreadFork } from '../../utils/threadFork'
import { openSideChat, useCanOpenSideChat } from '../../utils/sideChat'
import { archiveThreadWithUndo } from '../../utils/threadArchive'
import { buildOpenInSubmenu, useOpenTargets } from '../../utils/openTargets'
import { isDefaultChatWorkspacePathCandidate } from '../../../shared/defaultChatWorkspace'
import { SummaryHeaderAction } from './summary/SummaryHeaderAction'

interface ThreadHeaderProps {
  threadName: string
  threadId: string
  workspacePath: string
  remoteWorkspace?: boolean
  pluginSurfaceContext?: DesktopPluginThreadSurfaceContext | null
}

export function ThreadHeader({
  threadName,
  threadId,
  workspacePath,
  remoteWorkspace = false,
  pluginSurfaceContext = null
}: ThreadHeaderProps): JSX.Element {
  const t = useT()
  const [commitOpen, setCommitOpen] = useState(false)
  const [prepareOpen, setPrepareOpen] = useState(false)
  const [menuPosition, setMenuPosition] = useState<ContextMenuPosition | null>(null)
  const [renaming, setRenaming] = useState(false)
  const [renameValue, setRenameValue] = useState(threadName)
  const renameInputRef = useRef<HTMLInputElement>(null)
  const hasWrittenFiles = useConversationStore((s) => writtenFileSummaries(s.turnDiffs).length > 0)
  const ownedThread = useOwnedThread(threadId)
  const showSteps = useChatStepsStore((s) => s.shown[threadId] === true)
  const toggleSteps = useChatStepsStore((s) => s.toggle)
  const threadMenuResolvers = useDesktopPluginRegistry((s) => s.threadMenuResolvers)
  const activeThread = useThreadStore((s) => s.activeThread)
  const pinnedThreadIds = useThreadStore((s) => s.pinnedThreadIds)
  const togglePinnedThread = useThreadStore((s) => s.togglePinnedThread)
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

  const activeThreadIsSubAgent = activeThread ? isSubAgentThread(activeThread) : false
  const pinned = pinnedThreadIds.includes(threadId)
  const canFork = canForkThread(capabilities)
  const sideChatAvailable = useCanOpenSideChat()
  const chatThread = isDefaultChatWorkspacePathCandidate(activeThread?.workspacePath)
  const canForkIntoWorktree = canForkWorktree(capabilities) && !remoteWorkspace && !chatThread

  const openTargets = useOpenTargets(workspacePath, !remoteWorkspace)

  useEffect(() => {
    if (!renaming) setRenameValue(threadName)
  }, [threadName, renaming])

  useEffect(() => {
    if (renaming) {
      renameInputRef.current?.focus()
      renameInputRef.current?.select()
    }
  }, [renaming])

  function startRename(): void {
    setMenuPosition(null)
    setRenameValue(threadName)
    setRenaming(true)
  }

  async function commitRename(): Promise<void> {
    const newName = renameValue.trim()
    setRenaming(false)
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

  function cancelRename(): void {
    setRenaming(false)
    setRenameValue(threadName)
  }

  function handleRenameKeyDown(e: React.KeyboardEvent<HTMLInputElement>): void {
    if (e.key === 'Enter') { e.preventDefault(); void commitRename() }
    if (e.key === 'Escape') { e.preventDefault(); cancelRename() }
  }

  async function archiveThread(): Promise<void> {
    setMenuPosition(null)
    await archiveThreadWithUndo({ threadId, t })
  }

  function forkThread(mode: 'local' | 'worktree'): void {
    setMenuPosition(null)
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
  const showOpenIn = !remoteWorkspace && Boolean(workspacePath)
  const threadMenuContext: DesktopPluginThreadSurfaceContext = pluginSurfaceContext ?? {
    workspacePath: workspacePath || null,
    threadId,
    busy: false
  }
  const pluginMenuItems: ContextMenuEntry[] = resolveDesktopPluginThreadMenuItems(threadMenuResolvers, threadMenuContext)
    .map((entry) => toContextMenuEntry(entry, () => setMenuPosition(null)))
  const ownedMenuItems = ownedThread ? conductorMenuEntries(isConductorRecord(ownedThread) ? ownedThread : null, t, () => setMenuPosition(null)) : []
  const menuItems: ContextMenuEntry[] = ownedThread
    ? [
        ...(ownedThread.presentation === 'chat'
          ? [{
              label: t('threadHeader.showSteps'),
              icon: <ListTree size={14} />,
              selection: 'checkbox' as const,
              checked: showSteps,
              onClick: () => {
                setMenuPosition(null)
                toggleSteps(threadId)
              }
            }, ...(ownedMenuItems.length > 0 ? [{ type: 'separator' as const }] : [])]
          : []),
        ...ownedMenuItems
      ]
    : [
    ...(showOpenIn
      ? [buildOpenInSubmenu({
          view: openTargets,
          projectRoot: workspacePath,
          t,
          onPicked: () => setMenuPosition(null)
        })]
      : []),
    ...(!chatThread
      ? [{
          label: isPerforceWorkspace ? t('threadHeader.prepareChangelist') : t('threadHeader.commit'),
          icon: <CommitIcon size={14} />,
          title: commitDisabledReason,
          disabled: commitDisabledReason != null,
          onClick: () => {
            setMenuPosition(null)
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
          onClick: () => {
            setMenuPosition(null)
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
      <div
        style={{
          position: 'relative',
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          padding: '10px 16px',
          flexShrink: 0,
          height: 'var(--chrome-header-height)',
          boxSizing: 'border-box'
        }}
      >
        {renaming ? (
          <Input
            ref={renameInputRef}
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
            onKeyDown={handleRenameKeyDown}
            onBlur={() => { void commitRename() }}
            aria-label={t('threadHeader.renameAria')}
            style={{
              flex: 1,
              height: 'auto',
              fontSize: 'var(--conversation-font-size)',
              fontWeight: 600,
              background: 'var(--bg-secondary)',
              borderRadius: '4px',
              padding: '2px 6px'
            }}
          />
        ) : (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '4px',
              flex: 1,
              minWidth: 0
            }}
          >
            <SpaceBreadcrumb threadId={threadId} />
            <ActionTooltip
              label={ownedThread ? '' : t('threadHeader.renameTitle')}
              placement="bottom"
              wrapperStyle={{ flex: '0 1 auto', minWidth: 0, maxWidth: '100%' }}
            >
              <h1
                onDoubleClick={ownedThread ? undefined : startRename}
                style={{
                  margin: 0,
                  minWidth: 0,
                  maxWidth: '100%',
                  fontSize: 'var(--conversation-font-size)',
                  fontWeight: 600,
                  color: 'var(--text-primary)',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                  cursor: 'default',
                  userSelect: 'none'
                }}
              >
                <span
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '7px',
                    minWidth: 0,
                    maxWidth: '100%',
                    overflow: 'hidden'
                  }}
                >
                  <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {threadName}
                  </span>
                </span>
              </h1>
            </ActionTooltip>
          </div>
        )}

        {menuItems.length > 0 && (
          <MoreActionsButton
            size={28}
            label={t('threadHeader.moreActions')}
            open={menuPosition != null}
            onClick={(event) => {
              const rect = event.currentTarget.getBoundingClientRect()
              if (!remoteWorkspace) void openTargets.refresh()
              setMenuPosition({ x: rect.right - 200, y: rect.bottom + 4 })
            }}
          />
        )}

        {pluginSurfaceContext && (
          <DesktopPluginSurface name="thread.header.actions" context={pluginSurfaceContext} />
        )}
        {pluginSurfaceContext && <SummaryHeaderAction context={pluginSurfaceContext} />}

        <DetailPanelToggleButton />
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
      {menuPosition && (
        <ContextMenu
          position={menuPosition}
          onClose={() => setMenuPosition(null)}
          items={menuItems}
        />
      )}
    </>
  )
}

function SpaceBreadcrumb({ threadId }: { threadId: string }): JSX.Element | null {
  const t = useT()
  const active = useActiveSpace()
  if (!active || active.threadId !== threadId || !isFollowedChatLocation(active)) return null
  const label = t('conductor.name')
  return (
    <>
      <button
        type="button"
        className="dc-quiet-action"
        data-tone="secondary"
        onClick={openSpaceHome}
        data-testid="space-breadcrumb"
        style={{ flexShrink: 0, fontSize: 'var(--conversation-font-size)', fontWeight: 600, whiteSpace: 'nowrap' }}
      >
        {label}
      </button>
      <ChevronRight size={14} strokeWidth={2} aria-hidden style={{ flexShrink: 0, color: 'var(--text-dimmed)' }} />
    </>
  )
}

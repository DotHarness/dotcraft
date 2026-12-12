import { useState, useRef, useCallback, useEffect } from 'react'
import type { ThreadSummary } from '../../types/thread'
import { useThreadStore } from '../../stores/threadStore'
import { useUIStore } from '../../stores/uiStore'
import { useConnectionStore } from '../../stores/connectionStore'
import { useLocale, useT } from '../../contexts/LocaleContext'
import { formatRelativeTime } from '../../utils/relativeTime'
import { Input } from '../ui/Input'
import type { ContextMenuItem, ContextMenuPosition } from '../ui/ContextMenu'
import { ContextMenu } from '../ui/ContextMenu'
import { useConfirmDialog } from '../ui/ConfirmDialog'
import { Spinner } from '../ui/Spinner'
import { ThreadRowLayout } from './ThreadRowLayout'
import { Archive, ArrowRightLeft, CircleDot, Copy, Laptop, Link, Pencil, Pin, Trash2 } from 'lucide-react'
import { AUTOMATION_TASK_DRAG_MIME } from '../../utils/automationDrag'
import { THREAD_DRAG_MIME } from '../../utils/threadReferences'
import { useAutomationsStore } from '../../stores/automationsStore'
import { useDragDropStore } from '../../stores/dragDropStore'
import { addToast } from '../../stores/toastStore'
import { ActionTooltip } from '../ui/ActionTooltip'
import { IconButton } from '../ui/IconButton'
import { getSubAgentDepth, isSubAgentThread } from '../../utils/subAgentThreads'
import { canForkThread, canForkWorktree, runThreadFork } from '../../utils/threadFork'
import { archiveThreadWithUndo } from '../../utils/threadArchive'
import { isThreadUnread, updateThreadReadState } from '../../utils/threadReadState'
import { useWorkspaceProjectsStore } from '../../stores/workspaceProjectsStore'
import { sameWorkspaceProjectKey } from '../../../shared/workspaceProjectKey'
import { SidebarEntryDetailsCard } from './SidebarEntryDetailsCard'
import { useThreadEntryDetails, useThreadOriginBadge, workspacePathName } from './ThreadEntryDetails'
import { ThreadPullRequestGlyph } from './ThreadPullRequest'
import { hasThreadScheduledTask, ThreadScheduledTaskGlyph, useForegroundThreadScheduledTasks } from './ThreadScheduledTask'
import { ThreadRowTitle } from './ThreadRowTitle'
import { ThreadWaitingBadge } from './ThreadWaitingBadge'
import { useThreadWaitingStatus } from './threadWaitingStatus'
import { useThreadShowsRunning } from './threadRunningStatus'
import { useRememberRowSelection, useThreadRowSelected } from './threadRowSelection'
import { buildWorkspaceOpenDeepLink } from '../../../shared/desktopDeepLink'
import { buildOpenInSubmenu, resolveProjectOpenFolders, useOpenTargets } from '../../utils/openTargets'
import { useMoveToSectionMenuEntry } from './sections/moveToSectionMenu'
import { useSidebarSectionDrag } from './sections/sidebarSectionDrag'
import { NestedChatsToggle, useLinkedChatRow } from './linkedChatRow'
import type { NestedFamily } from './linkedChatNesting'
import { projectIdentity } from './projectThreads'

interface ThreadEntryProps {
  thread: ThreadSummary
  nestDepth?: number
  nestedFamily?: NestedFamily<ThreadSummary>
}

export function ThreadEntry({ thread, nestDepth = 0, nestedFamily }: ThreadEntryProps): JSX.Element {
  const locale = useLocale()
  const t = useT()
  const {
    setActiveThreadId,
    renameThread,
    pinnedThreadIds,
    togglePinnedThread,
    pendingApprovalThreadIds,
    pendingUserInputThreadIds,
    threadListProjectKey
  } = useThreadStore()
  const setActiveMainView = useUIStore((s) => s.setActiveMainView)
  const projects = useWorkspaceProjectsStore((s) => s.projects)
  const chat = useWorkspaceProjectsStore((s) => s.chat)
  const foregroundProjectId = useWorkspaceProjectsStore((s) => s.foregroundProjectId)
  const selected = useThreadRowSelected(thread.id)
  const rememberRowSelection = useRememberRowSelection()
  const isSubAgent = isSubAgentThread(thread)
  const subAgentDepth = getSubAgentDepth(thread)
  const showsRunning = useThreadShowsRunning(thread)

  const [contextMenu, setContextMenu] = useState<ContextMenuPosition | null>(null)
  const [renaming, setRenaming] = useState(false)
  const [renameValue, setRenameValue] = useState(thread.displayName ?? '')
  const [dropActive, setDropActive] = useState(false)
  const [anim, setAnim] = useState<'success' | 'fail' | null>(null)
  const [onScreen, setOnScreen] = useState(false)
  const renameInputRef = useRef<HTMLInputElement>(null)

  const dragActive = useDragDropStore((s) => s.active)
  const dragKind = dragActive?.kind ?? null
  const alreadyBound =
    dragKind === 'automation-task' &&
    dragActive!.alreadyBoundThreadId === thread.id
  const dimmedTarget =
    dragKind === 'automation-task' && thread.status !== 'active'

  useEffect(() => {
    if (!anim) return
    const timeout = anim === 'success' ? 700 : 360
    const t = setTimeout(() => setAnim(null), timeout)
    return () => clearTimeout(t)
  }, [anim])

  const displayName = thread.displayName ?? t('sidebar.newConversation')
  const relativeTime = formatRelativeTime(thread.lastActiveAt, new Date(), locale)
  const identityPath = thread.workspacePath || ''
  const ownsIdentity = (candidate: { projectId?: string; path: string; identityWorkspacePath?: string }): boolean =>
    [candidate.projectId, candidate.path, candidate.identityWorkspacePath]
      .some((value) => sameWorkspaceProjectKey(value, identityPath))
  const chatProject = chat && ownsIdentity(chat) ? chat : null
  const project = chatProject
    ?? projects.find(ownsIdentity)
    ?? projects.find((candidate) => sameWorkspaceProjectKey(candidate.projectId, foregroundProjectId))
    ?? null
  const projectName = chatProject
    ? t('chatsRail.title')
    : project?.name?.trim() || workspacePathName(identityPath)
  const deepLinkWorkspacePath = project?.remote
    ? null
    : project?.path.trim() || identityPath.trim() || null
  const openRoot = project?.remote
    ? null
    : thread.effectiveWorkspacePath?.trim() || thread.workspacePath?.trim() || null
  const linkedChat = useLinkedChatRow(thread, project ? projectIdentity(project) : identityPath)
  const scheduledTasks = useForegroundThreadScheduledTasks(thread, isSubAgent)
  const originConnectionKey = useConnectionStore((s) => s.status === 'connected' ? s.connectionKey : null)
  const originConnectionId = useConnectionStore((s) => s.connectionId)
  const origin = useThreadOriginBadge({
    thread,
    isSubAgent,
    connection: originConnectionKey ? { connectionKey: originConnectionKey, connectionId: originConnectionId } : null,
    t
  })
  const threadDetails = useThreadEntryDetails({
    thread: { ...thread, displayName },
    project,
    projectName,
    relativeTime,
    origin,
    scheduledTasks: scheduledTasks.automations,
    scheduledTasksInteractive: true,
    onScreen,
    startedFrom: linkedChat.startedFrom
  })
  const rowPull = threadDetails.rowPull
  const canPin = !isSubAgent && thread.status !== 'archived'
  const isPinned = canPin && pinnedThreadIds.includes(thread.id)
  const sectionDrag = useSidebarSectionDrag(
    canPin && !renaming && threadListProjectKey
      ? { kind: 'thread', projectKey: threadListProjectKey, threadId: thread.id }
      : null,
    isPinned ? () => togglePinnedThread(thread.id) : undefined
  )
  const waitingStatus = useThreadWaitingStatus(thread.id, {
    waitingOnApproval: pendingApprovalThreadIds.has(thread.id),
    waitingOnInput: pendingUserInputThreadIds.has(thread.id)
  })
  const showPendingInStatus =
    waitingStatus != null && !dropActive && !alreadyBound && anim !== 'success'
  const hasBadgeContent = dropActive || alreadyBound || anim === 'success'
  const showUnreadDot =
    !showsRunning
    && !isSubAgent
    && thread.status === 'active'
    && isThreadUnread(thread)
  const compactStatusColumn = '24px'
  const statusColumn = showPendingInStatus ? 'minmax(24px, max-content)' : compactStatusColumn
  const statusSlotWidth = showPendingInStatus ? 'max-content' : compactStatusColumn
  const statusSlotJustifySelf = showPendingInStatus ? 'end' : 'center'

  const performArchiveThread = useCallback(async (): Promise<void> => {
    await archiveThreadWithUndo({ threadId: thread.id, t })
  }, [t, thread.id])

  function handleClick(): void {
    if (renaming) return
    rememberRowSelection(thread.id)
    setActiveThreadId(thread.id)
    setActiveMainView('conversation')
  }

  function handleContextMenu(e: React.MouseEvent): void {
    e.preventDefault()
    setContextMenu({ x: e.clientX, y: e.clientY })
  }

  function handleTogglePinned(e: React.MouseEvent<HTMLButtonElement>): void {
    e.stopPropagation()
    togglePinnedThread(thread.id)
  }

  function startRename(): void {
    setRenameValue(thread.displayName ?? '')
    setRenaming(true)
    setContextMenu(null)
    setTimeout(() => renameInputRef.current?.select(), 0)
  }

  function commitRename(): void {
    const trimmed = renameValue.trim()
    if (trimmed) {
      renameThread(thread.id, trimmed)
      void window.api.appServer
        .sendRequest('thread/rename', { threadId: thread.id, displayName: trimmed })
        .catch((err: unknown) => console.error('thread/rename failed:', err))
    }
    setRenaming(false)
  }

  function cancelRename(): void {
    setRenaming(false)
    setRenameValue(thread.displayName ?? '')
  }

  function handleRenameKeyDown(e: React.KeyboardEvent<HTMLInputElement>): void {
    if (e.key === 'Enter') commitRename()
    if (e.key === 'Escape') cancelRename()
  }
  function isAutomationDrag(e: React.DragEvent): boolean {
    const types = e.dataTransfer?.types
    if (!types) return false
    for (let i = 0; i < types.length; i++) {
      if (types[i] === AUTOMATION_TASK_DRAG_MIME) return true
    }
    return false
  }

  function handleDragOver(e: React.DragEvent): void {
    if (!isAutomationDrag(e)) return
    if (alreadyBound || dimmedTarget) {
      e.dataTransfer.dropEffect = 'none'
      if (dropActive) setDropActive(false)
      return
    }
    e.preventDefault()
    e.dataTransfer.dropEffect = 'link'
    if (!dropActive) setDropActive(true)
  }

  function handleDragLeave(e: React.DragEvent): void {
    if (!isAutomationDrag(e)) return
    const related = e.relatedTarget as Node | null
    if (related && (e.currentTarget as Node).contains(related)) return
    setDropActive(false)
  }

  async function handleDrop(e: React.DragEvent): Promise<void> {
    if (!isAutomationDrag(e)) return
    e.preventDefault()
    setDropActive(false)
    // Clear before async work; native dragend arrives after drop.
    useDragDropStore.getState().end()

    if (alreadyBound || dimmedTarget) return

    const raw = e.dataTransfer.getData(AUTOMATION_TASK_DRAG_MIME)
    const title = e.dataTransfer.getData('text/plain')
    const taskId = raw.trim()
    if (!taskId) return
    const state = useAutomationsStore.getState()
    const task = state.automations.find((t) => t.id === taskId)
    if (!task) {
      addToast(t('auto.dnd.bindFailed', { error: taskId }), 'error')
      setAnim('fail')
      return
    }
    try {
      await state.save({ ...task, executionMode: 'thread', targetThreadId: thread.id }, task)
      addToast(
        t('auto.dnd.bindSuccess', { task: title || task.name, thread: displayName }),
        'success'
      )
      setAnim('success')
    } catch (err: unknown) {
      addToast(
        t('auto.dnd.bindFailed', { error: err instanceof Error ? err.message : String(err) }),
        'error'
      )
      setAnim('fail')
    }
  }

  return (
    <>
      <SidebarEntryDetailsCard
        label={displayName}
        width={240}
        content={threadDetails.content}
        onOpen={threadDetails.onOpen}
        interactive
        disabled={renaming || Boolean(dragKind) || sectionDrag.dragging}
        wrapperStyle={{ width: '100%' }}
      >
      <ThreadRowLayout
        isSubAgent={isSubAgent}
        subAgentDepth={subAgentDepth}
        nestDepth={nestDepth}
        canPin={canPin}
        subAgentLabel={t('threadEntry.subAgent')}
        hoverable={!renaming && !dragKind}
        rowTestId={`thread-entry-${thread.id}`}
        gridTestId={`thread-layout-${thread.id}`}
        nameTestId={`thread-title-${thread.id}`}
        badgeTestId={`thread-badge-slot-${thread.id}`}
        statusTestId={`thread-status-slot-${thread.id}`}
        name={
          <ThreadRowTitle
            title={displayName}
            worktreeBranch={thread.worktree?.branchName?.trim() || null}
            besideTitle={nestedFamily ? <NestedChatsToggle threadId={thread.id} family={nestedFamily} /> : undefined}
            onVisibilityChange={setOnScreen}
          />
        }
        nameStyle={{ fontWeight: 'var(--type-ui-weight)', overflow: 'visible', textOverflow: 'clip' }}
        statusColumn={statusColumn}
        statusSlotWidth={statusSlotWidth}
        statusJustifySelf={statusSlotJustifySelf}
        containerStyle={{
          cursor: dimmedTarget ? 'not-allowed' : 'pointer',
          backgroundColor: dropActive
            ? 'color-mix(in srgb, var(--accent) 14%, transparent)'
            : selected
              ? 'var(--sidebar-control-active)'
              : undefined,
          boxShadow: dropActive
            ? '0 0 0 2px color-mix(in srgb, var(--accent) 55%, transparent)'
            : alreadyBound
              ? 'inset 0 0 0 1px color-mix(in srgb, var(--accent) 40%, transparent)'
              : 'none',
          transform: dropActive ? 'scale(1.01)' : 'none',
          opacity: sectionDrag.dragging ? 0.4 : dimmedTarget ? 0.42 : 1,
          filter: dimmedTarget ? 'saturate(0.7)' : 'none',
          pointerEvents: dimmedTarget ? 'none' : 'auto',
          transition:
            `${dragKind ? 'background-color 100ms ease, ' : ''}box-shadow 140ms ease, transform 140ms ease, opacity 140ms ease`,
          animation:
            anim === 'success'
              ? 'dropSuccessPulse 700ms ease-out'
              : anim === 'fail'
                ? 'shake 320ms cubic-bezier(0.3, 0.7, 0.4, 1)'
                : undefined
        }}
        containerProps={{
          'aria-current': selected ? 'true' : undefined,
          tabIndex: 0,
          'aria-label': displayName,
          onClick: handleClick,
          onContextMenu: handleContextMenu,
          draggable: !renaming,
          onDragStart: (e) => {
            e.dataTransfer.setData(THREAD_DRAG_MIME, thread.id)
            e.dataTransfer.effectAllowed = 'link'
            sectionDrag.sourceProps.onDragStart?.(e)
          },
          onDragEnd: sectionDrag.sourceProps.onDragEnd,
          onDragOver: handleDragOver,
          onDragLeave: handleDragLeave,
          onDrop: (e) => void handleDrop(e)
        }}
        leading={
          <>
            {canPin && (
              <span
                style={{
                  width: 'var(--sidebar-leading-slot-width)',
                  minWidth: 'var(--sidebar-leading-slot-width)',
                  height: '24px',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0
                }}
              >
                <IconButton
                  icon={<PinIcon filled={isPinned} />}
                  label={isPinned ? t('threadEntry.unpin') : t('threadEntry.pin')}
                  tooltipLabel={isPinned ? t('threadEntry.unpin') : t('threadEntry.pin')}
                  tooltipPlacement="top"
                  size={22}
                  radius={6}
                  className="dc-thread-list-icon-button dc-thread-row__hover-action"
                  aria-pressed={isPinned}
                  data-pinned={isPinned ? 'true' : undefined}
                  data-testid={`thread-pin-${thread.id}`}
                  onClick={handleTogglePinned}
                  style={{ transition: 'opacity 120ms ease, color 120ms ease' }}
                />
              </span>
            )}
          </>
        }
        mainOverride={
          renaming ? (
            <Input
              ref={renameInputRef}
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              onKeyDown={handleRenameKeyDown}
              onBlur={commitRename}
              autoFocus
              style={{
                flex: 1,
                height: 'auto',
                backgroundColor: 'var(--sidebar-control-active)',
                borderRadius: '4px',
                padding: '1px 4px',
                minWidth: 0
              }}
              onClick={(e) => e.stopPropagation()}
            />
          ) : undefined
        }
        badge={
          hasBadgeContent ? (
            dropActive || alreadyBound ? (
              <span
                data-testid={
                  dropActive
                    ? `thread-drop-hint-${thread.id}`
                    : `thread-already-bound-${thread.id}`
                }
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  maxWidth: '150px',
                  minWidth: 0,
                  height: '18px',
                  padding: '2px 8px',
                  borderRadius: '999px',
                  border: '1px solid color-mix(in srgb, var(--accent) 40%, transparent)',
                  backgroundColor: dropActive
                    ? 'color-mix(in srgb, var(--accent) 22%, transparent)'
                    : 'color-mix(in srgb, var(--accent) 10%, transparent)',
                  color: 'var(--accent)',
                  fontSize: 'var(--type-secondary-size)',
                  lineHeight: 'var(--type-secondary-line-height)',
                  fontWeight: 'var(--type-ui-emphasis-weight)',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  flexShrink: 1
                }}
              >
                {dropActive ? t('auto.dnd.dropHere') : t('auto.dnd.alreadyBoundBadge')}
              </span>
            ) : (
              <span
                aria-hidden="true"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: 'var(--type-ui-size)',
                  lineHeight: 'var(--type-ui-line-height)',
                  color: 'var(--accent)',
                  animation: 'slideInBadge 450ms ease-out'
                }}
              >
                💬
              </span>
            )
          ) : undefined
        }
        status={
          <span
            className="dc-thread-row__status"
            style={{
              alignItems: 'center',
              justifyContent: 'center',
              width: '100%',
              overflow: 'hidden'
            }}
          >
            <span
              style={{
                minWidth: compactStatusColumn,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0
              }}
            >
              {showPendingInStatus ? (
                <ThreadWaitingBadge status={waitingStatus} />
              ) : showsRunning ? (
                <span className="dc-status-indicator">
                  <Spinner
                    label={t('threadEntry.turnRunning')}
                    testId={`thread-running-indicator-${thread.id}`}
                  />
                </span>
              ) : showUnreadDot ? (
                <ActionTooltip label={t('threadEntry.unread')}>
                  <span
                    className="dc-status-indicator"
                    role="img"
                    aria-label={t('threadEntry.unread')}
                    data-testid={`thread-unread-${thread.id}`}
                  >
                    <span className="dc-status-indicator__dot" data-tone="unread" />
                  </span>
                </ActionTooltip>
              ) : hasThreadScheduledTask(scheduledTasks) ? (
                <ThreadScheduledTaskGlyph summary={scheduledTasks} />
              ) : rowPull ? (
                <ThreadPullRequestGlyph pull={rowPull} />
              ) : null}
            </span>
          </span>
        }
        statusExtra={
          !isSubAgent ? (
            <IconButton
              icon={<Archive size={14} strokeWidth={2} aria-hidden="true" />}
              label={t('threadEntry.archive')}
              tooltipLabel={t('threadEntry.archive')}
              tooltipPlacement="top"
              size={24}
              radius={8}
              className="dc-thread-list-icon-button dc-thread-row__hover-action dc-thread-row__archive"
              onClick={(e) => {
                e.stopPropagation()
                void performArchiveThread()
              }}
              style={{
                borderRadius: 'var(--sidebar-icon-control-radius)',
                position: 'absolute',
                right: 0,
                top: '50%',
                transform: 'translateY(-50%)',
                transition: 'opacity 120ms ease, color 120ms ease',
                zIndex: 2
              }}
            />
          ) : undefined
        }
      />
      </SidebarEntryDetailsCard>

      {contextMenu && (
        <ThreadEntryContextMenu
          position={contextMenu}
          onClose={() => setContextMenu(null)}
          onRename={startRename}
          onArchive={performArchiveThread}
          thread={thread}
          deepLinkWorkspacePath={deepLinkWorkspacePath}
          openRoot={openRoot}
          allowLifecycleActions={!isSubAgent}
          linkedChatItems={linkedChat.menuItems}
        />
      )}
    </>
  )
}

export function PinIcon({ filled }: { filled: boolean }): JSX.Element {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <path
        d="M5.2 1.9h5.6l-.8 4 2.1 2.1v1.2H8.7l-.5 4.5H6.8l-.5-4.5H2.9V8l2.1-2.1-.8-4Z"
        fill={filled ? 'currentColor' : 'none'}
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinejoin="round"
      />
    </svg>
  )
}

interface ThreadEntryContextMenuProps {
  position: ContextMenuPosition
  onClose: () => void
  onRename: () => void
  onArchive: () => Promise<void>
  thread: ThreadSummary
  deepLinkWorkspacePath: string | null
  openRoot: string | null
  allowLifecycleActions: boolean
  linkedChatItems: ContextMenuItem[]
}

function ThreadEntryContextMenu({
  position,
  onClose,
  onRename,
  onArchive,
  thread,
  deepLinkWorkspacePath,
  openRoot,
  allowLifecycleActions,
  linkedChatItems
}: ThreadEntryContextMenuProps): JSX.Element {
  const t = useT()
  const openTargets = useOpenTargets(openRoot, openRoot != null)
  const projects = useWorkspaceProjectsStore((s) => s.projects)
  const openFolders = openRoot
    ? resolveProjectOpenFolders({
        effectiveWorkspacePath: openRoot,
        projectWorkspacePath: deepLinkWorkspacePath ?? thread.workspacePath,
        projects
      })
    : []
  const confirm = useConfirmDialog()
  const capabilities = useConnectionStore((s) => s.capabilities)
  const canFork = canForkThread(capabilities)
  const canForkIntoWorktree = canForkWorktree(capabilities)
  const {
    removeThreadTree,
    activeThreadId,
    setActiveThreadId,
    pinnedThreadIds,
    togglePinnedThread,
    threadListProjectKey
  } = useThreadStore()
  const threadId = thread.id
  const pinned = pinnedThreadIds.includes(threadId)
  const moveToSection = useMoveToSectionMenuEntry(
    allowLifecycleActions && threadListProjectKey && !isSubAgentThread(thread)
      ? { kind: 'thread', projectKey: threadListProjectKey, threadId }
      : null,
    pinned ? () => togglePinnedThread(threadId) : undefined
  )
  const readState = thread.readState
  const unread = isThreadUnread(thread)

  async function handleDelete(): Promise<void> {
    onClose()
    const ok = await confirm({
      title: t('threadEntry.deleteTitle'),
      message: t('threadEntry.deleteMessage'),
      confirmLabel: t('threadEntry.delete'),
      danger: true
    })
    if (!ok) return
    try {
      await window.api.appServer.sendRequest('thread/delete', { threadId })
      if (activeThreadId === threadId) setActiveThreadId(null)
      removeThreadTree(threadId)
    } catch {
    }
  }

  function handleTogglePinned(): void {
    togglePinnedThread(threadId)
  }

  function handleFork(mode: 'local' | 'worktree'): void {
    void runThreadFork({
      threadId,
      mode,
      t
    })
  }

  async function handleCopySessionId(): Promise<void> {
    await navigator.clipboard.writeText(threadId)
    addToast(t('toast.copied'), 'success')
  }

  async function handleCopyDeepLink(): Promise<void> {
    if (!deepLinkWorkspacePath) return
    await navigator.clipboard.writeText(buildWorkspaceOpenDeepLink(deepLinkWorkspacePath, threadId))
    addToast(t('toast.copied'), 'success')
  }

  return (
    <ContextMenu
      position={position}
      onClose={onClose}
      items={[
        ...(openRoot
          ? [
              buildOpenInSubmenu({
                view: openTargets,
                projectRoot: openRoot,
                projectRoots: openFolders,
                onOpenInNewWindow: deepLinkWorkspacePath
                  ? () => {
                      void window.api.workspace.openNewWindow({
                        workspacePath: deepLinkWorkspacePath,
                        threadId
                      })
                    }
                  : undefined,
                t,
                onPicked: onClose
              }),
              { type: 'separator' as const }
            ]
          : []),
        ...(allowLifecycleActions
          ? [
              {
                label: pinned ? t('threadEntry.unpin') : t('threadEntry.pin'),
                icon: <Pin size={14} aria-hidden />,
                onClick: handleTogglePinned
              }
            ]
          : []),
        ...(moveToSection ? [moveToSection] : []),
        ...linkedChatItems,
        {
          label: t('threadEntry.rename'),
          icon: <Pencil size={14} aria-hidden />,
          onClick: onRename
        },
        ...(allowLifecycleActions && readState
          ? [
              {
                label: unread ? t('threadEntry.markRead') : t('threadEntry.markUnread'),
                icon: <CircleDot size={14} aria-hidden />,
                onClick: () => void updateThreadReadState(threadId, readState, unread ? 'read' : 'unread')
              }
            ]
          : []),
        ...(allowLifecycleActions
          ? [
              {
                label: t('threadEntry.archive'),
                icon: <Archive size={14} aria-hidden />,
                onClick: async () => {
                  onClose()
                  await onArchive()
                }
              }
            ]
          : []),
        { type: 'separator' as const },
        {
          label: t('threadEntry.copySessionId'),
          icon: <Copy size={14} aria-hidden />,
          onClick: () => void handleCopySessionId()
        },
        ...(deepLinkWorkspacePath
          ? [
              {
                label: t('threadEntry.copyDeepLink'),
                icon: <Link size={14} aria-hidden />,
                onClick: () => void handleCopyDeepLink()
              }
            ]
          : []),
        ...(allowLifecycleActions && canFork
          ? [
              { type: 'separator' as const },
              {
                label: t('fork.intoLocal'),
                icon: <Laptop size={14} aria-hidden />,
                onClick: () => handleFork('local')
              },
              ...(canForkIntoWorktree
                ? [
                    {
                      label: t('fork.intoWorktree'),
                      icon: <ArrowRightLeft size={14} aria-hidden />,
                      onClick: () => handleFork('worktree')
                    }
                  ]
                : [])
            ]
          : []),
        ...(allowLifecycleActions
          ? [
              { type: 'separator' as const },
              {
                label: t('threadEntry.delete'),
                icon: <Trash2 size={14} aria-hidden />,
                onClick: handleDelete,
                danger: true
              }
            ]
          : [])
      ]}
    />
  )
}

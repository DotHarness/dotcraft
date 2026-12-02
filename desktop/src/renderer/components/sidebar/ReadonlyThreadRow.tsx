import { useState, type CSSProperties } from 'react'
import { Archive, Copy, ExternalLink } from 'lucide-react'
import { useLocale, useT } from '../../contexts/LocaleContext'
import { addToast } from '../../stores/toastStore'
import type { ThreadSummary } from '../../types/thread'
import { archiveWorkspaceThread } from '../../utils/archiveWorkspaceThread'
import { formatRelativeTime } from '../../utils/relativeTime'
import { getSubAgentDepth, isSubAgentThread } from '../../utils/subAgentThreads'
import { isThreadUnread } from '../../utils/threadReadState'
import type { WorkspaceProjectSummary } from '../../../shared/workspaceProjects'
import { normalizeWorkspaceProjectKey } from '../../../shared/workspaceProjectKey'
import { buildWorkspaceOpenDeepLink } from '../../../shared/desktopDeepLink'
import { ActionTooltip } from '../ui/ActionTooltip'
import { ContextMenu, type ContextMenuPosition } from '../ui/ContextMenu'
import { IconButton } from '../ui/IconButton'
import { Spinner } from '../ui/Spinner'
import { PinIcon } from './ThreadEntry'
import { useThreadEntryDetails, useThreadOriginBadge } from './ThreadEntryDetails'
import { ThreadRowLayout } from './ThreadRowLayout'
import { SidebarEntryDetailsCard } from './SidebarEntryDetailsCard'
import { isRemoteProject, projectIdentity } from './projectThreads'
import { useThreadShowsRunning } from './threadRunningStatus'
import { ThreadPullRequestGlyph } from './ThreadPullRequest'
import { hasThreadScheduledTask, ThreadScheduledTaskGlyph, useSecondaryThreadScheduledTasks } from './ThreadScheduledTask'
import { ThreadRowTitle } from './ThreadRowTitle'
import { ThreadWaitingBadge } from './ThreadWaitingBadge'
import { useThreadWaitingStatus } from './threadWaitingStatus'
import { useRememberRowSelection, useThreadRowSelected } from './threadRowSelection'
import { openProjectThread } from './projectConnectionActions'
import { useMoveToSectionMenuEntry } from './sections/moveToSectionMenu'
import { useSidebarSectionDrag } from './sections/sidebarSectionDrag'
import { NestedChatsToggle, useLinkedChatRow } from './linkedChatRow'
import type { NestedFamily } from './linkedChatNesting'

function toggleWorkspacePin(
  workspacePath: string,
  threadId: string,
  currentPinnedIds: string[]
): Promise<void> {
  const workspaceKey = normalizeWorkspaceProjectKey(workspacePath)
  const id = threadId.trim()
  if (!workspaceKey || !id) return Promise.resolve()
  const next = currentPinnedIds.includes(id)
    ? currentPinnedIds.filter((existing) => existing !== id)
    : [id, ...currentPinnedIds]
  return window.api.settings.set({ pinnedThreadIdsByWorkspace: { [workspaceKey]: next } })
}

export function ReadonlyThreadRow({
  thread,
  project,
  pinned = false,
  nestDepth = 0,
  nestedFamily
}: {
  thread: ThreadSummary
  project: WorkspaceProjectSummary
  pinned?: boolean
  nestDepth?: number
  nestedFamily?: NestedFamily<ThreadSummary>
  variant?: 'project' | 'pinned'
}): JSX.Element {
  const locale = useLocale()
  const t = useT()
  const rememberRowSelection = useRememberRowSelection()
  const selected = useThreadRowSelected(thread.id)
  const waitingStatus = useThreadWaitingStatus(thread.id, thread.runtime)
  const waiting = waitingStatus != null
  const showsRunning = useThreadShowsRunning(thread)
  const running = !waiting && showsRunning
  const displayName = thread.displayName ?? t('sidebar.newConversation')
  const relativeTime = formatRelativeTime(thread.lastActiveAt, new Date(), locale)
  const subAgent = isSubAgentThread(thread)
  const showUnreadDot = !running && !waiting && !subAgent && isThreadUnread(thread)
  const [onScreen, setOnScreen] = useState(false)
  const linkedChat = useLinkedChatRow(thread, projectIdentity(project))
  const scheduledTasks = useSecondaryThreadScheduledTasks(thread, project, subAgent)
  const origin = useThreadOriginBadge({
    thread,
    isSubAgent: subAgent,
    connection: project.connectionKey
      ? { connectionKey: project.connectionKey, connectionId: project.connectionId ?? null }
      : null,
    t
  })
  const threadDetails = useThreadEntryDetails({
    thread: { ...thread, displayName },
    project,
    projectName: project.name || project.path,
    relativeTime,
    origin,
    scheduledTasks: scheduledTasks.automations,
    onScreen,
    startedFrom: linkedChat.startedFrom
  })
  const rowProjectKey = projectIdentity(project)
  const subAgentDepth = getSubAgentDepth(thread)
  const [contextMenu, setContextMenu] = useState<ContextMenuPosition | null>(null)
  const supportsLocalActions = !subAgent && !isRemoteProject(project)
  const isPinned = pinned
  const sectionItem = subAgent || !rowProjectKey ? null
    : { kind: 'thread' as const, projectKey: rowProjectKey, threadId: thread.id }
  const beforeSectionMove = isPinned && supportsLocalActions
    ? () => toggleWorkspacePin(project.path, thread.id, project.pinnedThreadIds ?? [])
    : undefined
  const moveToSection = useMoveToSectionMenuEntry(sectionItem, beforeSectionMove)
  const sectionDrag = useSidebarSectionDrag(sectionItem, beforeSectionMove)
  const statusColumn = running
    ? '24px'
    : waiting
      ? 'minmax(74px, max-content)'
      : 'minmax(24px, max-content)'
  const statusSlotWidth = running ? '24px' : 'max-content'
  const statusSlotMinWidth = '24px'
  const statusSlotJustifySelf = running ? 'center' : 'end'
  const statusContentJustify = 'center'

  async function copySessionId(): Promise<void> {
    await navigator.clipboard.writeText(thread.id)
    addToast(t('toast.copied'), 'success')
  }

  async function copyDeepLink(): Promise<void> {
    if (isRemoteProject(project)) return
    await navigator.clipboard.writeText(buildWorkspaceOpenDeepLink(project.path, thread.id))
    addToast(t('toast.copied'), 'success')
  }

  async function openThread(): Promise<void> {
    rememberRowSelection(thread.id)
    await openProjectThread(project, thread.id)
  }

  const statusContent = (
    <span
      className="dc-thread-row__status"
      style={{
        alignItems: 'center',
        justifyContent: statusContentJustify,
        width: running ? '100%' : 'auto',
        fontSize: 'var(--type-secondary-size)',
        lineHeight: 'var(--type-secondary-line-height)',
        whiteSpace: 'nowrap',
        overflow: 'hidden',
        textOverflow: 'clip'
      }}
    >
      {running ? (
        <span className="dc-status-indicator">
          <Spinner
            label={t('threadEntry.turnRunning')}
            testId={`project-thread-running-indicator-${rowProjectKey}-${thread.id}`}
          />
        </span>
      ) : waiting ? (
        <ThreadWaitingBadge status={waitingStatus} />
      ) : showUnreadDot ? (
        <ActionTooltip label={t('threadEntry.unread')}>
          <span
            className="dc-status-indicator"
            role="img"
            aria-label={t('threadEntry.unread')}
            data-testid={`project-thread-unread-${rowProjectKey}-${thread.id}`}
          >
            <span className="dc-status-indicator__dot" data-tone="unread" />
          </span>
        </ActionTooltip>
      ) : hasThreadScheduledTask(scheduledTasks) ? (
        <ThreadScheduledTaskGlyph summary={scheduledTasks} />
      ) : threadDetails.rowPull ? (
        <ThreadPullRequestGlyph pull={threadDetails.rowPull} />
      ) : null}
    </span>
  )

  return (
    <>
    <SidebarEntryDetailsCard
      label={displayName}
      width={240}
      content={threadDetails.content}
      onOpen={threadDetails.onOpen}
      disabled={sectionDrag.dragging}
      interactive
      wrapperStyle={{ width: '100%' }}
    >
      <ThreadRowLayout
        isSubAgent={subAgent}
        subAgentDepth={subAgentDepth}
        nestDepth={nestDepth}
        canPin={!subAgent}
        subAgentLabel={t('threadEntry.subAgent')}
        rowTestId={`project-thread-entry-${rowProjectKey}-${thread.id}`}
        gridTestId={`project-thread-layout-${rowProjectKey}-${thread.id}`}
        statusTestId={`project-thread-status-${rowProjectKey}-${thread.id}`}
        leading={
          subAgent ? undefined : (
            <span
              data-testid={`project-thread-leading-${rowProjectKey}-${thread.id}`}
              style={readonlyLeadingSlotStyle}
            >
              {supportsLocalActions ? (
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
                  data-testid={`project-thread-pin-${rowProjectKey}-${thread.id}`}
                  onClick={(e) => {
                    e.stopPropagation()
                    void toggleWorkspacePin(project.path, thread.id, project.pinnedThreadIds ?? []).catch((error: unknown) =>
                      addToast(error instanceof Error ? error.message : String(error), 'error')
                    )
                  }}
                  style={{ transition: 'opacity 120ms ease, color 120ms ease' }}
                />
              ) : (
                pinned && (
                  <ReadonlyPinnedIcon
                    label={t('threadGroup.pinned')}
                    testId={`project-thread-pinned-${rowProjectKey}-${thread.id}`}
                  />
                )
              )}
            </span>
          )
        }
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
        statusSlotMinWidth={statusSlotMinWidth}
        statusJustifySelf={statusSlotJustifySelf}
        status={statusContent}
        statusExtra={
          supportsLocalActions ? (
            <IconButton
              icon={<Archive size={14} strokeWidth={2} aria-hidden="true" />}
              label={t('threadEntry.archive')}
              tooltipLabel={t('threadEntry.archive')}
              tooltipPlacement="top"
              size={24}
              radius={8}
              className="dc-thread-list-icon-button dc-thread-row__hover-action dc-thread-row__archive"
              data-testid={`project-thread-archive-${rowProjectKey}-${thread.id}`}
              onClick={(e) => {
                e.stopPropagation()
                void archiveWorkspaceThread(project.path, thread, t)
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
        active={selected}
        hoverable
        containerStyle={{ cursor: 'pointer', textAlign: 'left', opacity: sectionDrag.dragging ? 0.4 : undefined }}
        containerProps={{
          ...sectionDrag.sourceProps,
          'aria-current': selected ? 'true' : undefined,
          tabIndex: 0,
          'aria-label': displayName,
          onClick: () => void openThread(),
          onContextMenu: (event) => {
            event.preventDefault()
            setContextMenu({ x: event.clientX, y: event.clientY })
          }
        }}
      />
    </SidebarEntryDetailsCard>
    {contextMenu && (
      <ContextMenu
        position={contextMenu}
        onClose={() => setContextMenu(null)}
        items={[
          ...(moveToSection ? [moveToSection] : []),
          ...(linkedChat.detachItem ? [linkedChat.detachItem] : []),
          ...(moveToSection || linkedChat.detachItem ? [{ type: 'separator' as const }] : []),
          {
            label: t('threadEntry.copySessionId'),
            icon: <Copy size={14} aria-hidden />,
            onClick: () => void copySessionId()
          },
          ...(!isRemoteProject(project)
            ? [
                {
                  label: t('threadEntry.copyDeepLink'),
                  icon: <ExternalLink size={14} aria-hidden />,
                  onClick: () => void copyDeepLink()
                }
              ]
            : [])
        ]}
      />
    )}
    </>
  )
}

const readonlyLeadingSlotStyle: CSSProperties = {
  width: 'var(--sidebar-leading-slot-width)',
  minWidth: 'var(--sidebar-leading-slot-width)',
  height: '24px',
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  flexShrink: 0
}

function ReadonlyPinnedIcon({
  label,
  testId
}: {
  label: string
  testId: string
}): JSX.Element {
  return (
    <ActionTooltip label={label} placement="top">
      <span
        aria-label={label}
        data-testid={testId}
        style={{
          width: 'var(--sidebar-leading-slot-width)',
          minWidth: 'var(--sidebar-leading-slot-width)',
          height: '24px',
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: 'var(--text-secondary)',
          flexShrink: 0
        }}
      >
        <PinIcon filled />
      </span>
    </ActionTooltip>
  )
}

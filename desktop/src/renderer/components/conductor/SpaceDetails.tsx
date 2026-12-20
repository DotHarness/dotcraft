import type { JSX } from 'react'
import { CircleDashed, Cloud, Folder, MessageSquare, Monitor, Pause, Server, Settings2 } from 'lucide-react'
import type { OwnedThreadRecord } from '../../../shared/ownedThreads'
import type { WorkspaceProjectSummary } from '../../../shared/workspaceProjects'
import { useT } from '../../contexts/LocaleContext'
import { useLinkedChats } from '../../stores/linkedChatsStore'
import { useProjectAppearance } from '../../stores/projectAppearanceStore'
import { ProjectAppearanceButton } from '../projects/ProjectAppearanceButton'
import { ProjectMarkerIcon } from '../projects/ProjectMarker'
import { isRemoteProject, projectIdentity } from '../sidebar/projectThreads'
import { SidebarEntryDetailsActionRow } from '../sidebar/SidebarEntryDetailsActionRow'
import { FollowedChatMark, openFollowedChatInProject } from './followedChats'
import { updateConductorSpace } from './conductorThread'
import { openSpaceSettings } from './spaceDialogs'
import { SpaceMarker } from './SpaceMarker'
import { useSpaceProjects } from './useSpaceProjects'

export function SpaceDetails({ record }: { record: OwnedThreadRecord }): JSX.Element {
  const t = useT()
  const chats = useLinkedChats(record.threadId)
  const projects = useSpaceProjects(record)
  const waiting = chats.filter((chat) => chat.status === 'waitingForInput')
  const running = chats.filter((chat) => chat.status === 'running').length
  const scope = record.scope!

  return (
    <>
      <div className="sidebar-entry-details-header">
        <ProjectAppearanceButton
          inline
          appearance={scope.appearance ?? null}
          projectName={record.title}
          fallback={<SpaceMarker record={record} />}
          onChange={(appearance) => { void updateConductorSpace(record, { appearance: appearance ?? undefined }) }}
        />
        <span className="sidebar-entry-details-title">{record.title}</span>
      </div>
      <div className="sidebar-entry-details-row">
        {record.paused ? <Pause size={14} strokeWidth={1.8} aria-hidden /> : <CircleDashed size={14} strokeWidth={1.8} aria-hidden />}
        <span>
          {[
            ...(record.paused ? [t('conductor.paused')] : []),
            t(chats.length === 1 ? 'projectsRail.threadCountOne' : 'projectsRail.threadCountMany', { count: chats.length }),
            ...(waiting.length > 0 ? [t('projectsRail.waitingCount', { count: waiting.length })] : []),
            ...(running > 0 ? [t('projectsRail.runningCount', { count: running })] : [])
          ].join(' · ')}
        </span>
      </div>
      {waiting.length > 0 && (
        <div className="sidebar-entry-details-list">
          {waiting.map((chat) => (
            <SidebarEntryDetailsActionRow
              key={`${chat.projectId}:${chat.threadId}`}
              icon={<MessageSquare size={14} strokeWidth={1.8} aria-hidden />}
              label={chat.title}
              ariaLabel={`${t('conductor.openInProject')}: ${chat.title}`}
              trailing={<FollowedChatMark chat={chat} />}
              onClick={() => openFollowedChatInProject(chat)}
            />
          ))}
        </div>
      )}
      <div className="sidebar-entry-details-divider" />
      {projects.length === 0 ? (
        <div className="sidebar-entry-details-row">
          <Folder size={14} strokeWidth={1.8} aria-hidden />
          <span>{t('conductor.space.noProjects')}</span>
        </div>
      ) : (
        <div className="sidebar-entry-details-list">
          {projects.map((item) => (
            <div key={item.id} className="sidebar-entry-details-row">
              <SpaceProjectIcon project={item.project} />
              <span title={item.name}>{item.name}</span>
            </div>
          ))}
        </div>
      )}
      <div className="sidebar-entry-details-divider" />
      <SidebarEntryDetailsActionRow
        icon={<Settings2 size={14} strokeWidth={1.8} aria-hidden />}
        label={t('conductor.space.edit')}
        ariaLabel={t('conductor.space.edit')}
        onClick={() => openSpaceSettings(record)}
      />
    </>
  )
}

function SpaceProjectIcon({ project }: { project?: WorkspaceProjectSummary }): JSX.Element {
  const remote = project ? isRemoteProject(project) : false
  const appearance = useProjectAppearance(project && !remote ? projectIdentity(project) : null)
  if (appearance) {
    return (
      <span className="sidebar-entry-details-icon" aria-hidden>
        <ProjectMarkerIcon appearance={appearance} size={14} strokeWidth={1.8} />
      </span>
    )
  }
  const Icon = remote
    ? (project?.remote?.source === 'device'
      ? Monitor
      : project?.remote?.source === 'servers' || project?.remote?.source === 'ssh' ? Server : Cloud)
    : Folder
  return <Icon size={14} strokeWidth={1.8} aria-hidden />
}

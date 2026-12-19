import type { JSX } from 'react'
import { CircleDashed, Folder, MessageSquare, Pause, Settings2 } from 'lucide-react'
import type { OwnedThreadRecord } from '../../../shared/ownedThreads'
import { useT } from '../../contexts/LocaleContext'
import { useLinkedChats } from '../../stores/linkedChatsStore'
import { ProjectAppearanceButton } from '../projects/ProjectAppearanceButton'
import { SidebarEntryDetailsActionRow } from '../sidebar/SidebarEntryDetailsActionRow'
import { FollowedChatMark, openFollowedChatInProject } from './followedChats'
import { updateConductorSpace } from './conductorThread'
import { openSpaceSettings } from './spaceDialogs'
import { SpaceMarker } from './SpaceMarker'
import { useSpaceProjects } from './useSpaceProjects'

export function SpaceDetails({ record }: { record: OwnedThreadRecord }): JSX.Element {
  const t = useT()
  const chats = useLinkedChats(record.threadId)
  const projects = useSpaceProjects()(record)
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
          onChange={(appearance) => { void updateConductorSpace(record, { ...scope, appearance: appearance ?? undefined }) }}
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
      <div className="sidebar-entry-details-row sidebar-entry-details-row--wrap">
        <Folder size={14} strokeWidth={1.8} aria-hidden />
        <span>{projects}</span>
      </div>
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

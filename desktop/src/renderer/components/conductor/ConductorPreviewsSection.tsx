import { useEffect, useMemo, useState, type JSX } from 'react'
import { Globe2 } from 'lucide-react'
import { useT } from '../../contexts/LocaleContext'
import { isActiveDevServer, type DevServerSnapshot } from '../../../shared/devServers'
import type { LinkedChatSummary } from '../../../shared/linkedChats'
import { sameWorkspaceProjectKey } from '../../../shared/workspaceProjectKey'
import { useConductorPreviewStore } from '../../stores/conductorPreviewStore'
import { useLinkedChats } from '../../stores/linkedChatsStore'
import { canShowFollowedChat } from '../../stores/sideChatStore'
import { useWorkspaceProjectsStore } from '../../stores/workspaceProjectsStore'
import { GLYPH, Section } from '../conversation/summary/SummaryRows'
import { projectIdentity } from '../sidebar/projectThreads'
import { SidebarEntryDetailsCard } from '../sidebar/SidebarEntryDetailsCard'
import { ThreadRowTitle } from '../sidebar/ThreadRowTitle'
import { openFollowedChatInProject } from './followedChats'
import styles from './ConductorTab.module.css'

const VISIBLE = 5
const CARD_WIDTH = 300

function useLocalChats(parentThreadId: string): readonly LinkedChatSummary[] {
  const chats = useLinkedChats(parentThreadId)
  const projects = useWorkspaceProjectsStore((state) => state.projects)
  return useMemo(() => chats.filter((chat) => !projects.some((project) =>
    project.kind === 'remote' && sameWorkspaceProjectKey(projectIdentity(project), chat.projectId))), [chats, projects])
}

function useChatServers(chats: readonly LinkedChatSummary[]): ReadonlyMap<string, readonly DevServerSnapshot[]> {
  const [servers, setServers] = useState<ReadonlyMap<string, readonly DevServerSnapshot[]>>(new Map())
  const scopeKey = JSON.stringify(chats.map(({ threadId, git, workspacePath }) => ({ threadId, folder: git?.worktreePath ?? workspacePath })))
  useEffect(() => {
    const scopes = JSON.parse(scopeKey) as Array<{ threadId: string; folder: string }>
    let active = true
    const read = (): void => {
      void Promise.all(scopes.map(async (scope) => {
        const list = await window.api.devServers.list(scope).catch(() => null)
        return [scope.threadId, (list?.servers ?? []).filter(isActiveDevServer)] as const
      })).then((entries) => { if (active) setServers(new Map(entries)) })
    }
    read()
    const stops = [...new Set(scopes.map((scope) => scope.folder))].map((folder) => window.api.devServers.watch(folder, read))
    return () => {
      active = false
      for (const stop of stops) stop()
    }
  }, [scopeKey])
  return servers
}

export function ConductorPreviewsSection({ parentThreadId }: { parentThreadId: string }): JSX.Element | null {
  const t = useT()
  const chats = useLocalChats(parentThreadId)
  const servers = useChatServers(chats)
  const [expanded, setExpanded] = useState(false)
  const rows = chats
    .toSorted((a, b) => b.createdAt.localeCompare(a.createdAt))
    .flatMap((chat) => (servers.get(chat.threadId) ?? []).map(({ serverId, name, url }) => ({ serverId, name, url, chat })))
  if (rows.length === 0) return null

  const capped = !expanded && rows.length > VISIBLE
  return (
    <Section
      sectionKey="conductor-previews"
      title={t('conductor.previews')}
      count={rows.length}
      footer={capped ? (
        <button type="button" className={styles.more} onClick={() => setExpanded(true)}>{t('threadList.showMore')}</button>
      ) : undefined}
    >
      {(capped ? rows.slice(0, VISIBLE) : rows).map(({ serverId, name, url, chat }) => (
        <li key={serverId}>
          <SidebarEntryDetailsCard label={name} width={CARD_WIDTH} interactive content={<PreviewCard url={url} chat={chat} />}>
            <button
              type="button"
              className="conversation-summary-row conversation-summary-row--action"
              data-title-marquee="true"
              aria-haspopup="dialog"
              onClick={() => {
                if (canShowFollowedChat(chat.projectId)) {
                  useConductorPreviewStore.getState().open({ parentThreadId, chat, page: { kind: 'server', url, name } })
                } else openFollowedChatInProject(chat)
              }}
            >
              <span className="conversation-summary-row__leading" aria-hidden="true"><Globe2 {...GLYPH} /></span>
              <span className={styles.text}>
                <span className={styles.title}><ThreadRowTitle title={name} /></span>
                {' '}
                <span className={styles.detail}>{chat.title}</span>
              </span>
            </button>
          </SidebarEntryDetailsCard>
        </li>
      ))}
    </Section>
  )
}

function PreviewCard({ url, chat }: { url: string; chat: LinkedChatSummary }): JSX.Element {
  const picture = useConductorPreviewStore((state) => state.pictures[url])
  return (
    <div className={styles.previewCard}>
      <div className={styles.previewAddress}><Globe2 size={14} strokeWidth={1.75} aria-hidden /><span>{url.replace(/^https?:\/\//, '')}</span></div>
      {picture ? <img className={styles.previewPicture} src={picture} alt="" /> : null}
      <div className={styles.previewOrigin}>{chat.title} · {chat.projectName}</div>
    </div>
  )
}

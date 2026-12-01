import { useEffect, useState } from 'react'
import { MascotOutfit, PersonalMascot, Spinner } from '@dotcraft/plugin'
import type {
  DesktopLocalizedText,
  DesktopPluginHost,
  DesktopPluginLinkedChat,
  DesktopPluginOwnedThread,
  DesktopPluginSpaceContribution,
  DesktopPluginSpaceSidebarProps,
  DesktopPluginSurfaceWrapperProps
} from '@dotcraft/plugin'
import { CONDUCTOR_OUTFIT } from './conductorOutfit'
import {
  buildConductorMenuEntries,
  useConductorThread,
  type ConductorLifecycleHooks
} from './conductor-lifecycle'
import { CONDUCTOR_KEY, SILENT_REPLY_TOKEN } from './conductor-proactive'
import conductorInstructions from './prompts/conductor.md?raw'
import { ConductorIcon } from './ConductorIcon'
import { conductorLocalizedText, translateConductor, useConductorI18n } from './conductor-i18n'
import './conductor.css'

const SPACE_ID = 'conductor'

const CONDUCTOR_INSTRUCTIONS = conductorInstructions.trimEnd()

export function findConductor(host: DesktopPluginHost): DesktopPluginOwnedThread | null {
  return host.threads.findOwned(CONDUCTOR_KEY)
}

export async function openConductor(host: DesktopPluginHost): Promise<void> {
  const conductor = await host.threads.ensureOwned({
    key: CONDUCTOR_KEY,
    space: SPACE_ID,
    title: translateConductor(host.environment.locale, 'conductor'),
    silentReplyToken: SILENT_REPLY_TOKEN,
    presentation: 'chat',
    config: {
      developerInstructions: CONDUCTOR_INSTRUCTIONS,
      approvalPolicy: 'autoApprove'
    }
  })
  await host.navigation.openThread(conductor.threadId, conductor.workspacePath)
}

export function conductorSpace(
  label: DesktopLocalizedText,
  hooks?: ConductorLifecycleHooks
): DesktopPluginSpaceContribution {
  return {
    id: SPACE_ID,
    label,
    icon: ConductorIcon,
    order: 10,
    views: [],
    sidebar: ConductorSpaceSidebar,
    contextMenu: (host) => buildConductorMenuEntries(host, hooks),
    guide: {
      title: conductorLocalizedText('guideTitle'),
      body: conductorLocalizedText('introDescription'),
      action: conductorLocalizedText('guideAction'),
      media: ConductorGuideMedia
    },
    open: openConductor
  }
}

function ConductorGuideMedia(): JSX.Element {
  return (
    <MascotOutfit {...CONDUCTOR_OUTFIT}>
      <PersonalMascot size={120} />
    </MascotOutfit>
  )
}

const GUIDE_LOOKBACK_MS = 7 * 24 * 60 * 60 * 1000

export async function requestConductorGuide(host: DesktopPluginHost): Promise<void> {
  if (host.session.busy || findConductor(host)) return
  const projects = await host.workspaces.listLocalProjects()
  const since = Date.now() - GUIDE_LOOKBACK_MS
  const recent = projects.filter(({ lastOpenedAt }) => lastOpenedAt && Date.parse(lastOpenedAt) >= since)
  if (recent.length >= 3) host.ui.requestSpaceGuide(SPACE_ID)
}

function useConductorLinkedChats(host: DesktopPluginHost, threadId: string | undefined): readonly DesktopPluginLinkedChat[] {
  const [chats, setChats] = useState<readonly DesktopPluginLinkedChat[]>([])

  useEffect(() => {
    if (!threadId) {
      setChats([])
      return
    }
    let active = true
    void host.threads.linked(threadId).then((list) => {
      if (active) setChats(list)
    }, () => {})
    const unsubscribe = host.threads.onLinkedChange(threadId, (list) => {
      if (active) setChats(list)
    })
    return () => {
      active = false
      unsubscribe()
    }
  }, [host, threadId])

  return chats
}

function FollowedChatStatus({ chat, open, waitingLabel }: {
  chat: DesktopPluginLinkedChat
  open: boolean
  waitingLabel: string
}): JSX.Element | null {
  const { state } = chat
  if (state === 'waiting') {
    return (
      <span className="dc-status-badge" data-size="compact" data-tone="warning">
        <span className="dc-status-badge__label">{waitingLabel}</span>
      </span>
    )
  }
  if (state === 'working') {
    return (
      <span className="dc-status-indicator">
        <Spinner label="Working" />
      </span>
    )
  }
  if (open || !chat.unread) return null
  if (state === 'failed') {
    return (
      <span className="dc-status-indicator">
        <span className="dc-status-indicator__dot" data-tone="error" />
      </span>
    )
  }
  if (state === 'done') {
    return (
      <span className="dc-status-indicator">
        <span className="dc-status-indicator__dot" data-tone="unread" />
      </span>
    )
  }
  return null
}

function ConductorSpaceSidebar({ host, location }: DesktopPluginSpaceSidebarProps): JSX.Element | null {
  const { t } = useConductorI18n()
  const conductor = useConductorThread(host)
  const linkedChats = useConductorLinkedChats(host, conductor?.threadId)
  if (linkedChats.length === 0) return null
  return (
    <div className="cnd-following">
      <div className="cnd-following__heading">{t('following')}</div>
      {linkedChats.map((chat) => {
        const open = location.kind === 'thread' && location.threadId === chat.threadId
        return (
          <button
            key={`${chat.projectId}:${chat.threadId}`}
            type="button"
            className="cnd-following__row"
            aria-current={open ? 'page' : undefined}
            onClick={() => void host.navigation.openThread(chat.threadId, chat.workspacePath)}
          >
            <span className="cnd-following__meta">
              <span className="cnd-following__title">{chat.title}</span>
              <span className="cnd-following__project">{chat.projectName}</span>
            </span>
            <span className="cnd-following__status">
              <FollowedChatStatus chat={chat} open={open} waitingLabel={t('waitingOnYou')} />
            </span>
          </button>
        )
      })}
    </div>
  )
}

export function ConductorPermissions({ host, context, children }: DesktopPluginSurfaceWrapperProps<'composer.toolbar.permissions'>): JSX.Element | null {
  return context.threadId && context.threadId === findConductor(host)?.threadId ? null : <>{children}</>
}

export function ConductorMascot({ host, context, children }: DesktopPluginSurfaceWrapperProps<'composer.mascot'>): JSX.Element {
  if (!context.threadId || context.threadId !== findConductor(host)?.threadId) return <>{children}</>
  return <MascotOutfit {...CONDUCTOR_OUTFIT}>{children}</MascotOutfit>
}

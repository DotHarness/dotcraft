import { useEffect, useMemo, useState, type JSX } from 'react'
import { Archive, MessagesSquare } from 'lucide-react'
import { useT } from '../../../contexts/LocaleContext'
import {
  revealSideChat,
  sideChatIndicator,
  sideChatOrdinals,
  sideChatsOf,
  useSideChatStore,
  type SideChat,
  type SideChatIndicator
} from '../../../stores/sideChatStore'
import { useThreadStore } from '../../../stores/threadStore'
import { addToast } from '../../../stores/toastStore'
import { ThreadWaitingBadge } from '../../sidebar/ThreadWaitingBadge'
import { IconButton } from '../../ui/IconButton'
import { Spinner } from '../../ui/Spinner'
import { GLYPH, Row, Section } from './SummaryRows'

const ACTION_GLYPH = { size: 14, strokeWidth: 1.75 } as const
const NO_ATTACHED: never[] = []

interface SideChatRow {
  id: string
  threadId: string | null
  label: string
  indicator: SideChatIndicator
  chat: SideChat | null
  createdAt: string
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function SideChatsSection({ threadId }: { threadId: string }): JSX.Element | null {
  const t = useT()
  const chats = useSideChatStore((store) => store.chats)
  const attached = useSideChatStore((store) => store.attached.get(threadId) ?? NO_ATTACHED)
  const [archiving, setArchiving] = useState<string | null>(null)
  const parentArchived = useThreadStore((store) => store.activeThread?.id === threadId && store.activeThread.status === 'archived')

  useEffect(() => {
    if (parentArchived) return
    void useSideChatStore.getState().discover(threadId).catch(() => {})
  }, [parentArchived, threadId])

  const rows = useMemo(() => {
    const ordinals = sideChatOrdinals(chats, attached, threadId)
    const numbered = (id: string): string => {
      const ordinal = ordinals.get(id) ?? 1
      return ordinal === 1 ? t('sideChat.tabTitle') : t('sideChat.tabTitleNumbered', { number: ordinal })
    }
    const open = sideChatsOf(chats, threadId)
    const byThread = new Map(open.flatMap((chat) => chat.threadId ? [[chat.threadId, chat] as const] : []))
    const result: SideChatRow[] = open.map((chat) => ({
      id: chat.key,
      threadId: chat.threadId,
      label: chat.label,
      indicator: sideChatIndicator(chat),
      chat,
      createdAt: chat.createdAt
    }))
    for (const entry of attached) {
      if (byThread.has(entry.threadId)) continue
      result.push({
        id: entry.threadId,
        threadId: entry.threadId,
        label: entry.displayName ?? numbered(entry.threadId),
        indicator: entry.running ? 'running' : 'idle',
        chat: null,
        createdAt: entry.createdAt
      })
    }
    return result.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  }, [attached, chats, threadId, t])

  if (parentArchived || rows.length === 0) return null

  const open = (row: SideChatRow): void => {
    if (row.chat) {
      revealSideChat(row.chat)
      return
    }
    if (!row.threadId) return
    void useSideChatStore.getState().show(threadId, row.threadId, row.label).catch((error: unknown) => {
      addToast(t('sideChat.openFailed', { error: errorText(error) }), 'error')
    })
  }

  const archive = async (row: SideChatRow): Promise<void> => {
    if (!row.threadId || archiving) return
    setArchiving(row.id)
    try {
      await useSideChatStore.getState().archive(threadId, row.threadId)
    } catch (error) {
      addToast(t('threadArchive.toast.archiveFailed', { error: errorText(error) }), 'error')
    } finally {
      setArchiving(null)
    }
  }

  const archiveLabel = t('threadEntry.archive')
  return (
    <Section sectionKey="side-chats" title={t('summary.sideChats')} count={rows.length}>
      {rows.map((row) => (
        <Row
          key={row.id}
          leading={<MessagesSquare {...GLYPH} />}
          label={row.label}
          meta={row.indicator === 'idle' ? undefined : <SideChatStatus row={row} />}
          title={row.label}
          onClick={() => open(row)}
          trailing={row.threadId ? (
            <IconButton
              size={24}
              icon={archiving === row.id ? <Spinner size={14} /> : <Archive {...ACTION_GLYPH} />}
              label={archiveLabel}
              tooltipLabel={archiveLabel}
              disabled={archiving !== null}
              aria-busy={archiving === row.id || undefined}
              onClick={() => void archive(row)}
            />
          ) : undefined}
        />
      ))}
    </Section>
  )
}

function SideChatStatus({ row }: { row: SideChatRow }): JSX.Element | null {
  const t = useT()
  if (row.indicator === 'running') {
    return <span className="dc-status-indicator"><Spinner label={t('sideChat.running')} /></span>
  }
  if (row.indicator === 'needsResponse') {
    return <ThreadWaitingBadge status={row.chat?.pendingUserInput ? 'input' : 'approval'} />
  }
  if (row.indicator === 'unread') {
    return (
      <span className="dc-status-indicator" role="img" aria-label={t('sideChat.unread')}>
        <span className="dc-status-indicator__dot" data-tone="unread" />
      </span>
    )
  }
  return null
}

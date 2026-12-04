import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { ThreadSearchResult } from '@dotcraft/sdk/contracts'
import { MessagesSquare, Monitor } from 'lucide-react'
import { useT } from '../../contexts/LocaleContext'
import { useSideChatStore } from '../../stores/sideChatStore'
import { useThreadStore } from '../../stores/threadStore'
import { addToast } from '../../stores/toastStore'
import { useUIStore } from '../../stores/uiStore'
import { Input } from '../ui/Input'
import type { ThreadSummary } from '../../types/thread'
import { isSubAgentThread } from '../../utils/subAgentThreads'
import { isOwnedThreadId } from '../../../shared/ownedThreads'
import { IconButton } from '../ui/IconButton'
import { ShortcutBadge } from '../ui/ShortcutBadge'
import { ACTION_SHORTCUTS } from '../ui/shortcutKeys'
import { SidebarNavIcon } from './SidebarNavIcon'

interface ThreadSearchProps {
  workspaceName: string
}

export function ThreadSearch({ workspaceName }: ThreadSearchProps): JSX.Element {
  const t = useT()
  const [open, setOpen] = useState(false)

  useEffect(() => {
    const openSearch = (): void => setOpen(true)
    ;(window as Window & { __sidebarSearchFocus?: () => void }).__sidebarSearchFocus = openSearch
    return () => {
      delete (window as Window & { __sidebarSearchFocus?: () => void }).__sidebarSearchFocus
    }
  }, [])

  return (
    <>
      <IconButton
        className="dc-sidebar-icon-button"
        data-nav-icon-host=""
        size={28}
        label={t('threadSearch.open')}
        tooltipLabel={t('threadSearch.open')}
        shortcut={ACTION_SHORTCUTS.search}
        tooltipPlacement="bottom"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        icon={<SidebarNavIcon name="search" />}
      />

      {open && (
        <ThreadSearchDialog
          workspaceName={workspaceName}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  )
}

const CONTENT_SEARCH_DEBOUNCE_MS = 150
const MAX_RESULTS = 9

type SearchEntry =
  | { kind: 'thread'; thread: ThreadSummary }
  | { kind: 'sideChat'; id: string; parent: ThreadSummary; label: string }

interface ContentMatch {
  id: string
  parentId: string | null
  displayName: string | null
}

async function searchContents(term: string, accepts: (match: ContentMatch) => boolean): Promise<ContentMatch[]> {
  const matches: ContentMatch[] = []
  let shown = 0
  let cursor: string | null = null
  try {
    do {
      const page: ThreadSearchResult = await window.api.appServer.sendRequest('thread/search', {
        searchTerm: term,
        limit: MAX_RESULTS,
        sortKey: 'lastActiveAt',
        archived: false,
        includeAttachedThreads: true,
        ...(cursor ? { cursor } : {})
      })
      for (const { thread } of page.data) {
        const match = { id: thread.id, parentId: thread.attachedToThreadId ?? null, displayName: thread.displayName?.trim() || null }
        matches.push(match)
        if (accepts(match)) shown++
      }
      cursor = page.nextCursor ?? null
    } while (cursor && shown < MAX_RESULTS)
  } catch {
    return matches
  }
  return matches
}

function useContentMatches(query: string, accepts: (match: ContentMatch) => boolean): ContentMatch[] {
  const term = query.trim()
  const acceptsRef = useRef(accepts)
  acceptsRef.current = accepts
  const [answer, setAnswer] = useState<{ term: string; matches: ContentMatch[] }>({ term: '', matches: [] })

  useEffect(() => {
    if (!term) return
    let current = true
    const timer = setTimeout(() => {
      void searchContents(term, (match) => acceptsRef.current(match)).then((matches) => {
        if (current) setAnswer({ term, matches })
      })
    }, CONTENT_SEARCH_DEBOUNCE_MS)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [term])

  return term && answer.term === term ? answer.matches : []
}

interface ThreadSearchDialogProps {
  workspaceName: string
  onClose: () => void
}

function ThreadSearchDialog({ workspaceName, onClose }: ThreadSearchDialogProps): JSX.Element {
  const t = useT()
  const inputRef = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [highlighted, setHighlighted] = useState(0)
  const threadList = useThreadStore((s) => s.threadList)
  const setActiveThreadId = useThreadStore((s) => s.setActiveThreadId)
  const setActiveMainView = useUIStore((s) => s.setActiveMainView)

  const visible = useMemo(() => threadList
    .filter((thread) => thread.status !== 'archived' && !isSubAgentThread(thread) && !isOwnedThreadId(thread.id))
    .sort((a, b) => new Date(b.lastActiveAt).getTime() - new Date(a.lastActiveAt).getTime()), [threadList])
  const byId = useMemo(() => new Map(visible.map((thread) => [thread.id, thread])), [visible])
  const contentMatches = useContentMatches(query, (match) => byId.has(match.parentId ?? match.id))

  const visibleThreads = useMemo<SearchEntry[]>(() => {
    const trimmed = query.trim().toLowerCase()
    const titled = trimmed
      ? visible.filter((thread) => (thread.displayName ?? '').toLowerCase().includes(trimmed))
      : visible
    const entries: SearchEntry[] = titled.map((thread) => ({ kind: 'thread', thread }))
    const seen = new Set(titled.map((thread) => thread.id))
    for (const match of contentMatches) {
      const parent = byId.get(match.parentId ?? match.id)
      if (!parent || seen.has(match.id)) continue
      seen.add(match.id)
      entries.push(match.parentId
        ? { kind: 'sideChat', id: match.id, parent, label: match.displayName ?? t('sideChat.tabTitle') }
        : { kind: 'thread', thread: parent })
    }
    return entries.slice(0, MAX_RESULTS)
  }, [byId, contentMatches, query, t, visible])

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  useEffect(() => {
    setHighlighted(0)
  }, [query])

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent): void {
      const ctrl = event.ctrlKey || event.metaKey
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose()
        return
      }

      if (event.key === 'ArrowDown') {
        event.preventDefault()
        setHighlighted((current) => Math.max(0, Math.min(visibleThreads.length - 1, current + 1)))
        return
      }

      if (event.key === 'ArrowUp') {
        event.preventDefault()
        setHighlighted((current) => Math.max(0, current - 1))
        return
      }

      if (event.key === 'Enter') {
        event.preventDefault()
        openThread(visibleThreads[highlighted])
        return
      }

      if (ctrl && /^[1-9]$/.test(event.key)) {
        event.preventDefault()
        openThread(visibleThreads[Number(event.key) - 1])
      }
    }

    window.addEventListener('keydown', handleKeyDown, true)
    return () => window.removeEventListener('keydown', handleKeyDown, true)
  }, [highlighted, onClose, visibleThreads])

  function openThread(entry: SearchEntry | undefined): void {
    if (!entry) return
    const parentId = entry.kind === 'thread' ? entry.thread.id : entry.parent.id
    setActiveThreadId(parentId)
    setActiveMainView('conversation')
    onClose()
    if (entry.kind !== 'sideChat') return
    void useSideChatStore.getState().show(parentId, entry.id, entry.label).catch((error: unknown) => {
      addToast(t('sideChat.openFailed', { error: error instanceof Error ? error.message : String(error) }), 'error')
    })
  }

  const title = query.trim()
    ? t('threadSearchDialog.matches')
    : t('threadSearchDialog.recent')

  return createPortal(
    <div
      role="presentation"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 900,
        display: 'flex',
        alignItems: 'flex-start',
        justifyContent: 'center',
        paddingTop: '18vh',
        background: 'color-mix(in srgb, var(--bg-primary) 58%, transparent)',
        backdropFilter: 'blur(2px)'
      }}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('threadSearchDialog.aria')}
        style={{
          width: 'min(780px, calc(100vw - 48px))',
          border: '1px solid var(--border-default)',
          borderRadius: '28px',
          background: 'var(--bg-secondary)',
          boxShadow: 'var(--glass-shadow-soft)',
          padding: '16px 8px 10px'
        }}
      >
        <Input
          bare
          ref={inputRef}
          value={query}
          onChange={(event) => setQuery(event.currentTarget.value)}
          placeholder={t('threadSearchDialog.placeholder')}
          aria-label={t('threadSearchDialog.placeholder')}
          style={{
            height: '30px',
            background: 'transparent',
            fontSize: 'var(--type-body-size)',
            lineHeight: 'var(--type-body-line-height)',
            padding: '0 12px'
          }}
        />

        <div
          style={{
            padding: '12px 12px 6px',
            color: 'var(--text-dimmed)',
            fontSize: 'var(--type-ui-size)',
            lineHeight: 'var(--type-ui-line-height)',
            fontWeight: 'var(--type-ui-emphasis-weight)'
          }}
        >
          {title}
        </div>

        <div style={{ display: 'grid', gap: '2px' }}>
          {visibleThreads.map((entry, index) => {
            const selected = highlighted === index
            const sideChat = entry.kind === 'sideChat'
            return (
              <button
                key={sideChat ? entry.id : entry.thread.id}
                type="button"
                onClick={() => openThread(entry)}
                onMouseEnter={() => setHighlighted(index)}
                style={{
                  width: '100%',
                  minHeight: '42px',
                  border: 'none',
                  borderRadius: '18px',
                  display: 'grid',
                  gridTemplateColumns: '24px minmax(0, 1fr) auto auto',
                  alignItems: 'center',
                  gap: '10px',
                  padding: '0 12px',
                  background: selected ? 'var(--sidebar-control-active)' : 'transparent',
                  color: selected ? 'var(--text-primary)' : 'var(--text-secondary)',
                  cursor: 'pointer',
                  textAlign: 'left',
                  fontSize: 'var(--type-body-size)',
                  lineHeight: 'var(--type-body-line-height)'
                }}
              >
                {sideChat
                  ? <MessagesSquare size={17} strokeWidth={1.8} aria-hidden />
                  : <Monitor size={17} strokeWidth={1.8} aria-hidden />}
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {sideChat ? entry.label : entry.thread.displayName ?? t('sidebar.newConversation')}
                </span>
                <span
                  style={{
                    color: 'var(--text-dimmed)',
                    fontSize: 'var(--type-ui-size)',
                    lineHeight: 'var(--type-ui-line-height)',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                    maxWidth: '140px'
                  }}
                >
                  {sideChat ? entry.parent.displayName ?? t('sidebar.newConversation') : workspaceName}
                </span>
                <ShortcutBadge shortcut={['Mod', String(index + 1)]} />
              </button>
            )
          })}
        </div>

        {visibleThreads.length === 0 && (
          <div
            style={{
              padding: '18px 12px 20px',
              color: 'var(--text-dimmed)',
              fontSize: 'var(--type-body-size)',
              lineHeight: 'var(--type-body-line-height)'
            }}
          >
            {t('threadSearchDialog.empty')}
          </div>
        )}
      </div>
    </div>,
    document.body
  )
}

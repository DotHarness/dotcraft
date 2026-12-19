import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Folder, Globe, MessageSquare, MessagesSquare, Plug } from 'lucide-react'
import { useT } from '../../contexts/LocaleContext'
import { useLinkedChats } from '../../stores/linkedChatsStore'
import { useThreadStore } from '../../stores/threadStore'
import { useWorkspaceProjectsStore } from '../../stores/workspaceProjectsStore'
import { isOwnedThreadId } from '../../../shared/ownedThreads'
import type { ThreadSummary } from '../../types/thread'
import { fuzzyScore } from '../../utils/fuzzyMatch'
import {
  collectCrossProjectThreads,
  collectReachableProjects,
  searchCrossProjectThreads,
  searchProjectMentions,
  type CrossProjectThreadMentionItem,
  type ProjectMentionItem
} from '../../utils/conductorMentions'
import { searchThreadMentions, threadMentionTitle } from '../../utils/threadReferences'
import { useConductorByThread } from '../conductor/conductorThread'
import { ActionTooltip } from '../ui/ActionTooltip'
import { FileTypeIcon } from '../ui/FileTypeIcon'
import type { ThreadMentionSource } from './useComposerThreadReferences'
import type { ProjectMentionSource } from './useComposerProjectMentions'
import type { BrowserMentionSource } from './useComposerBrowserMentions'
import type { PluginMentionSource } from './useComposerPluginMentions'
import { BROWSER_MENTION_NAMES } from '../../utils/browserMentions'
import { searchPluginMentions } from '../../utils/pluginMentions'
import { pluginIconUrl, pluginSourceLabel, pluginSubtitle, pluginTitle } from '../plugins/PluginCatalogItem'
import type { PluginEntry } from '../../stores/pluginStore'
import { BROWSER_LOGO_URLS } from '../ui/browserLogos'
import type { BrowserFamily } from '../../../shared/chromeSetup'
import { useThreadContentSearch } from './useThreadContentSearch'
import { FileSearchIndexingState } from './FileSearchIndexingState'
import {
  MentionRowIcon,
  MentionSectionHeader,
  mentionEmptyStyle,
  MentionPopoverSurface,
  mentionRowDescStyle,
  mentionRowNameStyle,
  mentionRowStyle
} from './mentionPopoverUi'

const DEBOUNCE_MS = 80
const INDEX_POLL_MS = 1500
const MAX_RESULTS = 15
const EMPTY_QUERY_FILE_LIMIT = 8

export interface FileMatch {
  name: string
  relativePath: string
  dir: string
  kind?: 'file' | 'dir'
  positions?: number[]
}

type IndexStatus = 'empty' | 'building' | 'ready'

type MentionEntry =
  | { kind: 'project'; project: ProjectMentionItem }
  | { kind: 'file'; file: FileMatch }
  | { kind: 'thread'; thread: ThreadSummary; projectId?: string; projectName?: string; status?: 'running' | 'waiting' }
  | { kind: 'browser'; family: BrowserFamily }
  | { kind: 'plugin'; plugin: PluginEntry }

interface FileSearchPopoverProps {
  query: string
  visible: boolean
  workspacePath: string
  onSelect: (relativePath: string) => void
  onComplete: (query: string) => void
  onDismiss: () => void
  disableFileMentions?: boolean
  projectMentions?: ProjectMentionSource
  threadMentions?: ThreadMentionSource
  browserMentions?: BrowserMentionSource
  pluginMentions?: PluginMentionSource
}

export function FileSearchPopover({
  query,
  visible,
  workspacePath,
  onSelect,
  onComplete,
  onDismiss,
  disableFileMentions = false,
  projectMentions,
  threadMentions,
  browserMentions,
  pluginMentions
}: FileSearchPopoverProps): JSX.Element | null {
  const t = useT()
  const crossProject = threadMentions?.crossProject === true
  const grouped = disableFileMentions || Boolean(projectMentions) || crossProject
  const threadList = useThreadStore((s) => s.threadList)
  const runningTurnThreadIds = useThreadStore((s) => s.runningTurnThreadIds)
  const pendingApprovalThreadIds = useThreadStore((s) => s.pendingApprovalThreadIds)
  const pendingUserInputThreadIds = useThreadStore((s) => s.pendingUserInputThreadIds)
  const pendingPlanConfirmationThreadIds = useThreadStore((s) => s.pendingPlanConfirmationThreadIds)
  const workspaceProjects = useWorkspaceProjectsStore((s) => s.projects)
  const workspaceChat = useWorkspaceProjectsStore((s) => s.chat)
  const linkedChats = useLinkedChats(visible && crossProject ? threadMentions?.parentThreadId : null)
  const spaceProjectIds = useConductorByThread(crossProject ? threadMentions?.parentThreadId : null)?.scope?.projectIds
  const excludedThreadKey = visible ? threadMentions?.excludedThreadIds().join('\0') : undefined
  const excludedProjectKey = visible ? projectMentions?.excludedProjectIds().join('\0') : undefined
  const [loading, setLoading] = useState(false)
  const [files, setFiles] = useState<FileMatch[]>([])
  const [highlight, setHighlight] = useState(0)
  const [indexStatus, setIndexStatus] = useState<IndexStatus>('ready')
  const [indexedCount, setIndexedCount] = useState(0)
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pollRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastReq = useRef(0)
  const lastQueryRef = useRef('')
  const containerRef = useRef<HTMLDivElement>(null)
  const keyboardNavRef = useRef(false)
  const contentSearch = useThreadContentSearch(query, !crossProject && excludedThreadKey !== undefined)
  const chatWorkspaceLabel = t('fileSearch.projectChatWorkspace')

  const waitingThreadIds = useMemo(() => {
    const ids = new Set<string>()
    for (const id of pendingApprovalThreadIds) ids.add(id)
    for (const id of pendingUserInputThreadIds) ids.add(id)
    for (const id of pendingPlanConfirmationThreadIds) ids.add(id)
    return ids
  }, [pendingApprovalThreadIds, pendingUserInputThreadIds, pendingPlanConfirmationThreadIds])

  const projectEntries = useMemo<MentionEntry[]>(() => {
    if (!projectMentions || excludedProjectKey === undefined) return []
    const reachable = collectReachableProjects(workspaceProjects, workspaceChat, chatWorkspaceLabel)
    const excluded = excludedProjectKey ? excludedProjectKey.split('\0') : []
    return searchProjectMentions(reachable, query, excluded, spaceProjectIds)
      .map((project): MentionEntry => ({ kind: 'project', project }))
  }, [chatWorkspaceLabel, excludedProjectKey, projectMentions, query, spaceProjectIds, workspaceChat, workspaceProjects])

  const crossProjectThreadEntries = useMemo<MentionEntry[]>(() => {
    if (!crossProject || excludedThreadKey === undefined) return []
    const all = collectCrossProjectThreads({
      projects: workspaceProjects,
      chat: workspaceChat,
      chatLabel: chatWorkspaceLabel,
      linkedChats,
      runningTurnThreadIds,
      waitingThreadIds
    })
    const excluded = excludedThreadKey ? excludedThreadKey.split('\0') : []
    return searchCrossProjectThreads(all, query, excluded, spaceProjectIds).map(
      (item: CrossProjectThreadMentionItem): MentionEntry => ({
        kind: 'thread',
        thread: item.thread,
        projectId: item.projectId,
        projectName: item.projectName,
        status: item.status
      })
    )
  }, [chatWorkspaceLabel, crossProject, excludedThreadKey, linkedChats, query, runningTurnThreadIds, spaceProjectIds, waitingThreadIds, workspaceChat, workspaceProjects])

  const localThreads = useMemo(
    () => crossProject || excludedThreadKey === undefined
      ? []
      : searchThreadMentions(threadList.filter((thread) => !isOwnedThreadId(thread.id)), query, excludedThreadKey.split('\0'), contentSearch.threads),
    [contentSearch.threads, crossProject, excludedThreadKey, query, threadList]
  )

  const browserEntries = useMemo<MentionEntry[]>(() => {
    const q = query.trim().toLowerCase()
    return (browserMentions?.browsers ?? [])
      .filter((family) => BROWSER_MENTION_NAMES[family].toLowerCase().includes(q))
      .map((family) => ({ kind: 'browser', family }))
  }, [browserMentions?.browsers, query])

  const pluginEntries = useMemo<MentionEntry[]>(
    () => searchPluginMentions(pluginMentions?.plugins ?? [], query).map((plugin): MentionEntry => ({ kind: 'plugin', plugin })),
    [pluginMentions?.plugins, query]
  )

  const showSections = grouped || pluginEntries.length > 0 || browserEntries.length > 0

  const entries = useMemo<MentionEntry[]>(() => {
    if (grouped) {
      const chatEntries = crossProject
        ? crossProjectThreadEntries
        : localThreads.map((thread): MentionEntry => ({ kind: 'thread', thread }))
      return [...projectEntries, ...chatEntries, ...pluginEntries, ...browserEntries]
    }
    if (showSections) {
      const chatEntries = localThreads.map((thread): MentionEntry => ({ kind: 'thread', thread }))
      const fileEntries = files.map((file): MentionEntry => ({ kind: 'file', file }))
      return [...pluginEntries, ...browserEntries, ...chatEntries, ...fileEntries]
    }
    return mergeMentionEntries(files, localThreads, query)
  }, [browserEntries, crossProject, crossProjectThreadEntries, files, grouped, localThreads, pluginEntries, projectEntries, query, showSections])

  const loadBrowsers = browserMentions?.load
  const loadPlugins = pluginMentions?.load
  useEffect(() => {
    if (!visible) return
    loadBrowsers?.()
    loadPlugins?.()
  }, [loadBrowsers, loadPlugins, visible])
  const entryCount = entries.length

  const clearPoll = useCallback((): void => {
    if (pollRef.current) {
      clearTimeout(pollRef.current)
      pollRef.current = null
    }
  }, [])

  const runSearch = useCallback(
    async (q: string): Promise<void> => {
      if (disableFileMentions) return
      const id = ++lastReq.current
      const trimmed = q.trim()
      lastQueryRef.current = q
      setLoading(true)
      try {
        const res = await window.api.workspace.searchFiles({
          query: q,
          workspacePath,
          limit: trimmed ? MAX_RESULTS : EMPTY_QUERY_FILE_LIMIT
        })
        if (id !== lastReq.current) return
        const status: IndexStatus = res.indexStatus ?? 'ready'
        setFiles(res.files ?? [])
        setIndexStatus(status)
        setIndexedCount(res.indexedCount ?? 0)
        clearPoll()
        if (status === 'building') {
          pollRef.current = setTimeout(() => {
            void runSearch(lastQueryRef.current)
          }, INDEX_POLL_MS)
        }
      } catch {
        if (id !== lastReq.current) return
        setFiles([])
        setIndexStatus('ready')
      } finally {
        if (id === lastReq.current) setLoading(false)
      }
    },
    [clearPoll, disableFileMentions, workspacePath]
  )

  useEffect(() => {
    if (!visible || disableFileMentions) {
      setFiles([])
      setLoading(false)
      setIndexStatus('ready')
      setHighlight(0)
      clearPoll()
      return
    }
    if (debounceRef.current) clearTimeout(debounceRef.current)
    debounceRef.current = setTimeout(() => {
      void runSearch(query)
    }, DEBOUNCE_MS)
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current)
    }
  }, [query, visible, disableFileMentions, runSearch, clearPoll])

  useEffect(() => () => { clearPoll() }, [clearPoll])

  useEffect(() => {
    setHighlight(0)
  }, [entries])

  useEffect(() => {
    if (!visible || !keyboardNavRef.current) return
    keyboardNavRef.current = false
    const active = containerRef.current?.querySelector(`[data-entry-index="${highlight}"]`)
    if (active instanceof HTMLElement && typeof active.scrollIntoView === 'function') {
      active.scrollIntoView({ block: 'nearest' })
    }
  }, [highlight, visible, entries])

  useEffect(() => {
    if (!visible) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        onDismiss()
        return
      }
      if (entryCount === 0) return
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        e.stopPropagation()
        keyboardNavRef.current = true
        setHighlight((h) => Math.min(entryCount - 1, h + 1))
      } else if (e.key === 'ArrowUp') {
        e.preventDefault()
        e.stopPropagation()
        keyboardNavRef.current = true
        setHighlight((h) => Math.max(0, h - 1))
      } else if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault()
        e.stopPropagation()
        const entry = entries[highlight]
        if (entry?.kind === 'project') projectMentions?.onSelect(entry.project)
        else if (entry?.kind === 'plugin') pluginMentions?.onSelect(entry.plugin)
        else if (entry?.kind === 'browser') browserMentions?.onSelect(entry.family)
        else if (entry?.kind === 'thread') threadMentions?.onSelect(entry.thread, entry.projectId)
        else if (entry && e.key === 'Tab' && entry.file.kind === 'dir') onComplete(fileReferencePath(entry.file))
        else if (entry) onSelect(fileReferencePath(entry.file))
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => { window.removeEventListener('keydown', onKey, true) }
  }, [visible, entryCount, entries, highlight, onSelect, onComplete, onDismiss, projectMentions, threadMentions, browserMentions, pluginMentions])

  if (!visible) return null

  const sectionLabelFor = (kind: MentionEntry['kind']): string | null => {
    if (!showSections) return null
    if (kind === 'project') return t('fileSearch.sectionProjects')
    if (kind === 'plugin') return t('fileSearch.sectionPlugins')
    if (kind === 'browser') return t('fileSearch.sectionBrowsers')
    if (kind === 'thread') return t('fileSearch.sectionChats')
    if (kind === 'file') return t('fileSearch.sectionFiles')
    return null
  }

  return (
    <MentionPopoverSurface
      popupRef={containerRef}
      open={visible}
      role="listbox"
      maxHeight={260}
    >
      {!disableFileMentions && entryCount === 0 && (loading || (contentSearch.pending && indexStatus !== 'building')) && (
        <div style={mentionEmptyStyle}>{t('fileSearch.loading')}</div>
      )}
      {!disableFileMentions && !loading && entryCount === 0 && indexStatus === 'building' && (
        <FileSearchIndexingState
          label={indexedCount > 0
            ? t('fileSearch.buildingWithCount', { count: indexedCount })
            : t('fileSearch.building')}
        />
      )}
      {!loading && !contentSearch.pending && entryCount === 0 && indexStatus !== 'building' && query.trim() !== '' && (
        <div style={mentionEmptyStyle}>
          {t(disableFileMentions ? 'fileSearch.noMatchMentions' : 'fileSearch.noMatch')}
        </div>
      )}
      {!loading && entryCount === 0 && indexStatus !== 'building' && query.trim() === '' && (
        <div style={mentionEmptyStyle}>
          {t(disableFileMentions
            ? 'fileSearch.hintProjectsAndChats'
            : threadMentions ? 'fileSearch.hintWithChats' : 'fileSearch.hint')}
        </div>
      )}
      {entries.map((entry, i) => {
        const showSection = showSections && (i === 0 || entries[i - 1]?.kind !== entry.kind)
        const sectionLabel = showSection ? sectionLabelFor(entry.kind) : null
        const row = entry.kind === 'project' ? (
          <ActionTooltip label={entry.project.detail || entry.project.name} wrapperStyle={{ display: 'block', width: '100%' }}>
            <button
              type="button"
              role="option"
              data-entry-index={i}
              aria-selected={i === highlight}
              onMouseEnter={() => { setHighlight(i) }}
              onClick={() => { projectMentions?.onSelect(entry.project) }}
              className="dotcraft-sidebar-row-radius"
              style={mentionRowStyle(i === highlight)}
            >
              <MentionRowIcon tint="var(--ref-base)">
                {entry.project.kind === 'chat'
                  ? <MessageSquare size={15} strokeWidth={2} aria-hidden />
                  : entry.project.kind === 'remote'
                    ? <Globe size={15} strokeWidth={2} aria-hidden />
                    : <Folder size={15} strokeWidth={2} aria-hidden />}
              </MentionRowIcon>
              <span style={entry.project.detail ? mentionRowNameStyle : { ...mentionRowNameStyle, maxWidth: '100%', flexShrink: 1 }}>
                {highlightMatch(entry.project.name, query)}
              </span>
              {entry.project.detail && (
                <span style={mentionRowDescStyle}>
                  {highlightMatch(entry.project.detail, query)}
                </span>
              )}
            </button>
          </ActionTooltip>
        ) : entry.kind === 'plugin' ? (() => {
          const iconUrl = pluginIconUrl(entry.plugin)
          const title = pluginTitle(entry.plugin)
          const detail = pluginSubtitle(entry.plugin) || pluginSourceLabel(entry.plugin)
          return (
            <button
              type="button"
              role="option"
              data-entry-index={i}
              aria-selected={i === highlight}
              onMouseEnter={() => { setHighlight(i) }}
              onClick={() => { pluginMentions?.onSelect(entry.plugin) }}
              className="dotcraft-sidebar-row-radius"
              style={mentionRowStyle(i === highlight)}
            >
              <MentionRowIcon tint={iconUrl ? undefined : 'var(--ref-base)'}>
                {iconUrl
                  ? <img src={iconUrl} alt="" width={16} height={16} style={{ borderRadius: 4, objectFit: 'contain' }} />
                  : <Plug size={15} strokeWidth={2} aria-hidden />}
              </MentionRowIcon>
              <span style={detail ? mentionRowNameStyle : { ...mentionRowNameStyle, maxWidth: '100%', flexShrink: 1 }}>
                {highlightMatch(title, query)}
              </span>
              {detail && (
                <span style={mentionRowDescStyle}>
                  {highlightMatch(detail, query)}
                </span>
              )}
            </button>
          )
        })() : entry.kind === 'browser' ? (
          <button
            type="button"
            role="option"
            data-entry-index={i}
            aria-selected={i === highlight}
            onMouseEnter={() => { setHighlight(i) }}
            onClick={() => { browserMentions?.onSelect(entry.family) }}
            className="dotcraft-sidebar-row-radius"
            style={mentionRowStyle(i === highlight)}
          >
            <MentionRowIcon>
              <img src={BROWSER_LOGO_URLS[entry.family]} alt="" width={16} height={16} />
            </MentionRowIcon>
            <span style={mentionRowNameStyle}>{highlightMatch(BROWSER_MENTION_NAMES[entry.family], query)}</span>
            <span style={mentionRowDescStyle}>{t('settings.tab.computerControl')}</span>
          </button>
        ) : entry.kind === 'thread' ? (
          <button
            type="button"
            role="option"
            data-entry-index={i}
            aria-selected={i === highlight}
            onMouseEnter={() => { setHighlight(i) }}
            onClick={() => { threadMentions?.onSelect(entry.thread, entry.projectId) }}
            className="dotcraft-sidebar-row-radius"
            style={mentionRowStyle(i === highlight)}
          >
            <MentionRowIcon tint="var(--ref-base)">
              <MessagesSquare size={15} strokeWidth={2} aria-hidden />
            </MentionRowIcon>
            <span style={entry.projectName ? mentionRowNameStyle : { ...mentionRowNameStyle, maxWidth: '100%', flexShrink: 1 }}>
              {highlightMatch(threadMentionTitle(entry.thread), query)}
            </span>
            {entry.projectName && (
              <span style={mentionRowDescStyle}>
                {highlightMatch(entry.projectName, query)}
                {entry.status === 'waiting'
                  ? ` · ${t('fileSearch.chatStatusWaiting')}`
                  : entry.status === 'running'
                    ? ` · ${t('fileSearch.chatStatusRunning')}`
                    : ''}
              </span>
            )}
          </button>
        ) : (
          <ActionTooltip label={fileReferencePath(entry.file)} wrapperStyle={{ display: 'block', width: '100%' }}>
            <button
              type="button"
              role="option"
              data-entry-index={i}
              aria-selected={i === highlight}
              onMouseEnter={() => { setHighlight(i) }}
              onClick={() => { onSelect(fileReferencePath(entry.file)) }}
              className="dotcraft-sidebar-row-radius"
              style={mentionRowStyle(i === highlight)}
            >
              <MentionRowIcon>
                <FileTypeIcon path={entry.file.relativePath} dir={entry.file.kind === 'dir'} size={16} />
              </MentionRowIcon>
              <span style={mentionRowNameStyle}>
                {highlightPositions(entry.file.name, entry.file.relativePath.length - entry.file.name.length, entry.file.positions)}
              </span>
              <span style={mentionRowDescStyle}>
                {entry.file.dir ? highlightPositions(entry.file.dir, 0, entry.file.positions) : '.'}
              </span>
            </button>
          </ActionTooltip>
        )

        const key = entry.kind === 'project'
          ? `project:${entry.project.projectId}`
          : entry.kind === 'plugin'
            ? `plugin:${entry.plugin.key}`
            : entry.kind === 'browser'
              ? `browser:${entry.family}`
              : entry.kind === 'thread'
              ? `thread:${entry.projectId ?? ''}:${entry.thread.id}`
              : `${entry.file.kind ?? 'file'}:${entry.file.relativePath}`

        return (
          <Fragment key={key}>
            {sectionLabel && <MentionSectionHeader label={sectionLabel} />}
            {row}
          </Fragment>
        )
      })}
    </MentionPopoverSurface>
  )
}

function fileReferencePath(file: FileMatch): string {
  return file.kind === 'dir' ? `${file.relativePath}/` : file.relativePath
}

type SearchEntry = Extract<MentionEntry, { kind: 'file' | 'thread' }>

function mergeMentionEntries(files: FileMatch[], threads: ThreadSummary[], query: string): SearchEntry[] {
  const fileEntries: SearchEntry[] = files.map((file) => ({ kind: 'file', file }))
  const threadEntries: SearchEntry[] = threads.map((thread) => ({ kind: 'thread', thread }))
  if (threadEntries.length === 0) return fileEntries
  if (fileEntries.length === 0) return threadEntries

  const score = (entry: SearchEntry): number => Math.max(1, entry.kind === 'file'
    ? Math.max(fuzzyScore(entry.file.name, query), fuzzyScore(entry.file.relativePath, query))
    : fuzzyScore(threadMentionTitle(entry.thread), query))
  const merged: SearchEntry[] = []
  let fileIndex = 0
  let threadIndex = 0
  while (merged.length < MAX_RESULTS && (fileIndex < fileEntries.length || threadIndex < threadEntries.length)) {
    const file = fileEntries[fileIndex]
    const thread = threadEntries[threadIndex]
    if (file && (!thread || score(file) >= score(thread))) {
      merged.push(file)
      fileIndex += 1
    } else if (thread) {
      merged.push(thread)
      threadIndex += 1
    }
  }
  return merged
}

function highlightPositions(text: string, offset: number, positions: number[] | undefined): JSX.Element {
  const marked = new Set((positions ?? []).map((at) => at - offset).filter((at) => at >= 0 && at < text.length))
  if (marked.size === 0) return <>{text}</>
  const parts: JSX.Element[] = []
  let start = 0
  while (start < text.length) {
    const highlighted = marked.has(start)
    let end = start + 1
    while (end < text.length && marked.has(end) === highlighted) end += 1
    const part = text.slice(start, end)
    parts.push(highlighted ? <span key={start} style={{ color: 'var(--accent)' }}>{part}</span> : <span key={start}>{part}</span>)
    start = end
  }
  return <>{parts}</>
}

function highlightMatch(name: string, q: string): JSX.Element {
  const trimmed = q.trim()
  const lower = name.toLowerCase()
  const qi = trimmed.toLowerCase()
  const idx = lower.indexOf(qi)
  if (!trimmed || idx < 0) return <>{name}</>
  return (
    <>
      {name.slice(0, idx)}
      <span style={{ color: 'var(--accent)' }}>{name.slice(idx, idx + trimmed.length)}</span>
      {name.slice(idx + trimmed.length)}
    </>
  )
}

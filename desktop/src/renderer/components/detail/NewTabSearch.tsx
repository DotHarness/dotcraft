import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Globe, Search } from 'lucide-react'
import { useT } from '../../contexts/LocaleContext'
import { useConversationStore } from '../../stores/conversationStore'
import { useDetailPanelStore } from '../../stores/detailPanelStore'
import { openBrowserTab } from '../../utils/detailTabActions'
import { FileTypeIcon } from '../ui/FileTypeIcon'
import { Input } from '../ui/Input'
import { fuzzyMatch } from './QuickOpenContent'
import { openWorkspaceFile, useWorkspaceFiles } from './workspaceFileSearch'
import styles from './DetailPanelLauncher.module.css'

const MAX_FILE_SUGGESTIONS = 8

type Suggestion =
  | { kind: 'url'; key: string; address: string }
  | { kind: 'file'; key: string; name: string; dir: string; relativePath: string }

export function addressKind(input: string): 'strong' | 'weak' | null {
  const value = input.trim()
  if (!value || /\s/.test(value)) return null
  if (/^[a-z][a-z\d+.-]*:\/\//i.test(value) || /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/i.test(value) || /^www\./i.test(value)) {
    return 'strong'
  }
  return /^[^/\\]+\.[a-z]{2,}(:\d+)?(\/.*)?$/i.test(value) ? 'weak' : null
}

export function NewTabSearch({ tabId, draft, onDraftChange, focusNonce = 0, filesEnabled, browserEnabled, autoFocus }: {
  tabId?: string
  draft?: string
  onDraftChange?: (value: string) => void
  focusNonce?: number
  filesEnabled: boolean
  browserEnabled: boolean
  autoFocus: boolean
}): JSX.Element {
  const t = useT()
  const listId = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const workspacePath = useConversationStore((s) => s.workspacePath)
  const threadId = useDetailPanelStore((s) => s.currentThreadId)
  const { loadState, files } = useWorkspaceFiles(workspacePath, filesEnabled)
  const [localQuery, setLocalQuery] = useState('')
  const query = draft !== undefined ? draft : localQuery
  const setQuery = (value: string): void => {
    if (onDraftChange) onDraftChange(value)
    else setLocalQuery(value)
  }
  const [open, setOpen] = useState(false)
  const [selected, setSelected] = useState(0)

  useEffect(() => {
    if (autoFocus) inputRef.current?.focus({ preventScroll: true })
  }, [autoFocus, focusNonce, tabId])

  const suggestions = useMemo<Suggestion[]>(() => {
    if (!query.trim()) return []
    const fileRows: Suggestion[] = filesEnabled
      ? fuzzyMatch(query, files).slice(0, MAX_FILE_SUGGESTIONS).map(({ entry }) => ({
          kind: 'file', key: `file:${entry.relativePath}`, ...entry
        }))
      : []
    const kind = browserEnabled ? addressKind(query) : null
    if (!kind) return fileRows
    const urlRow: Suggestion = { kind: 'url', key: 'url', address: query.trim() }
    return kind === 'strong' ? [urlRow, ...fileRows] : [...fileRows, urlRow]
  }, [browserEnabled, files, filesEnabled, query])

  const choose = (suggestion: Suggestion | undefined): void => {
    if (!suggestion) return
    if (suggestion.kind === 'url') {
      openBrowserTab({ url: suggestion.address, label: t('viewer.newBrowserTab'), replaceTabId: tabId })
    } else if (workspacePath && threadId) {
      void openWorkspaceFile({ workspacePath, threadId, relativePath: suggestion.relativePath, replaceTabId: tabId }).catch(() => undefined)
    }
    setQuery('')
    setOpen(false)
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      setOpen(true)
      const step = event.key === 'ArrowDown' ? 1 : -1
      setSelected((index) => Math.min(Math.max(index + step, 0), Math.max(suggestions.length - 1, 0)))
    } else if (event.key === 'Enter') {
      event.preventDefault()
      choose(suggestions[selected])
    } else if (event.key === 'Escape') {
      event.preventDefault()
      if (query) setQuery('')
      else inputRef.current?.blur()
    }
  }

  const showList = open && query.trim() !== ''
  const status = !showList || suggestions.length > 0 ? null
    : !filesEnabled ? t('quickOpen.noMatch')
    : loadState === 'loading' ? t('quickOpen.loading')
    : loadState === 'error' ? t('quickOpen.retry')
    : t('quickOpen.noMatch')
  const placeholder = t('detailPanel.newTabSearchPlaceholder')

  return (
    <div className={styles.search}>
      <div className={styles.searchField}>
        <Search size={16} aria-hidden className={styles.searchIcon} />
        <Input
          ref={inputRef}
          bare
          className={styles.searchInput}
          value={query}
          disabled={!filesEnabled && !browserEnabled}
          placeholder={placeholder}
          aria-label={placeholder}
          role="combobox"
          aria-expanded={showList && suggestions.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          onChange={(event) => { setQuery(event.target.value); setSelected(0); setOpen(true) }}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onKeyDown={handleKeyDown}
        />
      </div>
      {showList && (
        <div className={styles.suggestions}>
          {status ? <div className={styles.suggestionStatus}>{status}</div> : (
            <ul id={listId} role="listbox" className={styles.suggestionList}>
              {suggestions.map((suggestion, index) => (
                <li
                  key={suggestion.key}
                  role="option"
                  aria-selected={index === selected}
                  className={styles.suggestion}
                  onMouseDown={(event) => event.preventDefault()}
                  onMouseEnter={() => setSelected(index)}
                  onClick={() => choose(suggestion)}
                >
                  {suggestion.kind === 'url' ? (
                    <>
                      <Globe size={14} aria-hidden className={styles.suggestionIcon} />
                      <span className={styles.suggestionName}>{t('detailPanel.newTabOpenAddress', { address: suggestion.address })}</span>
                    </>
                  ) : (
                    <>
                      <FileTypeIcon path={suggestion.relativePath} size={14} style={{ flexShrink: 0 }} />
                      <span className={styles.suggestionName}>{suggestion.name}</span>
                      {suggestion.dir && <span className={styles.suggestionDir}>{suggestion.dir}</span>}
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}

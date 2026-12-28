import { type FormEvent, type JSX, type KeyboardEvent, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ExternalLink, Globe, Search, X } from 'lucide-react'
import type { BrowserVisit } from '../../../../shared/viewer/browserFeedback'
import type { BrowserViewerTab } from '../../../../shared/viewer/types'
import { useLayerPresence } from '../../../contexts/LayerContext'
import { useT } from '../../../contexts/LocaleContext'
import { formatBrowserAddress } from '../../../utils/viewerUrlAddress'
import { useDismissOnViewportChange } from '../../ui/anchoredPopup'
import { IconButton } from '../../ui/IconButton'
import { Input } from '../../ui/Input'
import { addressSuggestions, type AddressSuggestion } from './browserAddressSuggestions'

const MAX_PAGES = 6
const MIN_WIDTH = 360
const VIEWPORT_INSET = 8
const GAP = 4

export interface BrowserAddressFieldProps {
  url: string
  onNavigate: (address: string) => void
  onSwitchTab: (tabId: string) => void
  otherTabs: () => BrowserViewerTab[]
  onDismiss?: () => void
  onOpenExternal: () => void
}

export function BrowserAddressField({ url, onNavigate, onSwitchTab, otherTabs, onDismiss, onOpenExternal }: BrowserAddressFieldProps): JSX.Element {
  const t = useT()
  const listId = useId()
  const formRef = useRef<HTMLFormElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const [value, setValue] = useState(url)
  const [editing, setEditing] = useState(false)
  const [open, setOpen] = useState(false)
  const [tabs, setTabs] = useState<BrowserViewerTab[]>([])
  const [pages, setPages] = useState<BrowserVisit[]>([])
  const [selected, setSelected] = useState(-1)
  const [position, setPosition] = useState({ left: 0, top: 0, width: MIN_WIDTH })

  useEffect(() => {
    if (!editing) setValue(url)
  }, [url, editing])

  useEffect(() => {
    if (!open) return
    let current = true
    void window.api.workspace.viewer.browser.suggestHistory({ query: value, limit: MAX_PAGES })
      .then(found => { if (current) setPages(found) })
      .catch(() => { if (current) setPages([]) })
    return () => { current = false }
  }, [open, value])

  const suggestions = useMemo(() => open ? addressSuggestions(value, tabs, pages) : [], [open, pages, tabs, value])
  const listed = suggestions.length > 0
  const active = suggestions[selected]
  const close = useCallback(() => {
    setOpen(false)
    setSelected(-1)
  }, [])

  useLayerPresence(listed)
  useDismissOnViewportChange(listRef, listed ? close : null)
  useLayoutEffect(() => {
    if (!listed || !formRef.current) return
    const rect = formRef.current.getBoundingClientRect()
    const width = Math.min(Math.max(rect.width, MIN_WIDTH), window.innerWidth - 2 * VIEWPORT_INSET)
    setPosition({
      left: Math.max(VIEWPORT_INSET, Math.min(rect.left, window.innerWidth - width - VIEWPORT_INSET)),
      top: rect.bottom + GAP,
      width
    })
  }, [listed])

  function show(): void {
    setTabs(otherTabs())
    setSelected(-1)
    setOpen(true)
  }

  function choose(suggestion: AddressSuggestion | undefined): void {
    close()
    setEditing(false)
    if (suggestion?.kind === 'tab') {
      setValue(url)
      onSwitchTab(suggestion.tabId)
    } else onNavigate(suggestion?.url ?? value)
  }

  function submit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault()
    choose(active)
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>): void {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (!listed) {
        show()
        return
      }
      const step = event.key === 'ArrowDown' ? 1 : -1
      const rows = suggestions.length + 1
      setSelected(index => (index + 1 + step + rows) % rows - 1)
    } else if (event.key === 'Escape') {
      event.preventDefault()
      if (listed) {
        event.stopPropagation()
        close()
        return
      }
      setEditing(false)
      onDismiss?.()
    }
  }

  function forget(address: string): void {
    setPages(current => current.filter(page => page.url !== address))
    setSelected(-1)
    void window.api.workspace.viewer.browser.removeHistory({ url: address })
  }

  return (
    <form ref={formRef} className="dc-browser-toolbar__address" onSubmit={submit}>
      <Input
        size="toolbar"
        frameless
        className="dc-browser-toolbar__field"
        value={value}
        role="combobox"
        aria-label={t('viewer.browser.urlPlaceholder')}
        aria-expanded={listed}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={active ? `${listId}-${selected}` : undefined}
        onFocus={() => {
          setEditing(true)
          if (!value) show()
        }}
        onBlur={() => {
          setEditing(false)
          close()
        }}
        onChange={(event) => {
          setValue(event.target.value)
          show()
        }}
        onKeyDown={handleKeyDown}
        placeholder={t('viewer.browser.urlPlaceholder')}
        autoCapitalize="off"
        autoCorrect="off"
      />
      <span className="dc-browser-toolbar__external">
        <IconButton
          size={24}
          radius={8}
          icon={<ExternalLink size={14} aria-hidden />}
          label={t('viewer.browser.openExternal')}
          tooltipLabel={t('viewer.browser.openExternal')}
          tooltipPlacement="bottom"
          onClick={onOpenExternal}
        />
      </span>
      {listed && createPortal(
        <ul ref={listRef} id={listId} role="listbox" className="dc-browser-suggestions" style={position}
          onMouseDown={event => event.preventDefault()}>
          {suggestions.map((suggestion, index) => (
            <li key={suggestion.key} id={`${listId}-${index}`} role="option" aria-selected={index === selected}
              className="dc-browser-suggestions__row" onClick={() => choose(suggestion)}>
              <SuggestionIcon suggestion={suggestion} />
              <span className="dc-browser-suggestions__title">
                {suggestion.kind === 'search' ? t('viewer.browser.searchWeb', { query: suggestion.query }) : suggestion.title}
              </span>
              {suggestion.kind === 'page' && <span className="dc-browser-suggestions__address">{formatBrowserAddress(suggestion.url)}</span>}
              {suggestion.kind === 'tab' && <span className="dc-browser-suggestions__action">{t('viewer.browser.switchToTab')}</span>}
              {suggestion.kind === 'page' && (
                <span className="dc-browser-suggestions__remove" onClick={event => event.stopPropagation()}>
                  <IconButton size={24} radius={8} tabIndex={-1} icon={<X size={14} aria-hidden />}
                    label={t('browser.downloads.remove')} tooltipLabel={t('browser.downloads.remove')}
                    onClick={() => forget(suggestion.url)} />
                </span>
              )}
            </li>
          ))}
        </ul>, document.body
      )}
    </form>
  )
}

function SuggestionIcon({ suggestion }: { suggestion: AddressSuggestion }): JSX.Element {
  if (suggestion.kind === 'search') return <Search size={14} aria-hidden className="dc-browser-suggestions__icon" />
  if (suggestion.kind === 'tab' && suggestion.faviconDataUrl) {
    return <img src={suggestion.faviconDataUrl} alt="" className="dc-browser-suggestions__icon" />
  }
  return <Globe size={14} aria-hidden className="dc-browser-suggestions__icon" />
}

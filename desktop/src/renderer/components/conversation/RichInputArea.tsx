import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ForwardedRef,
  type KeyboardEvent as ReactKeyboardEvent
} from 'react'
import { REF_SELECTOR, RICH_REFS_CLIPBOARD_MIME, isRefElement } from './richInputConstants'
import {
  buildEditorFragmentFromSegments,
  collectComposerDraftSegments,
  createRefSpan,
  parseComposerTextWithCatalog,
  replaceEditorContentFromSegments,
  serializeEditor,
  stringifyComposerDraftSegments,
  truncateEditorDomToSerializedLength,
  type ComposerRefCatalog
} from './richInputSerialization'
import type { ComposerDraftSegment } from '../../types/composerDraft'
import type { BrowserFamily } from '../../../shared/chromeSetup'
import { usePetEditorBridge } from '../desktopPet/editorBridge'
import { useRichInputSelectionReferences } from './useRichInputSelectionReferences'
import { useSkillRefIcons } from './useSkillRefIcons'
import { RichInputDictation, type RichInputDictationHandle } from './richInputDictation'

const MAX_ROWS = 8
const MAX_TEXT_LEN = 100_000
const PLACEHOLDER = 'Ask DotCraft anything…'
const EMPTY_REF_CATALOG: ComposerRefCatalog = {}

type RefType = 'file' | 'skill' | 'thread' | 'project' | 'browser' | 'plugin'
type RichInputContent = string | { text?: string; segments?: ComposerDraftSegment[] }
type SelectionRange = { start: number; end: number }

export interface RichInputAreaHandle extends RichInputDictationHandle {
  getText: () => string
  getSegments: () => ComposerDraftSegment[]
  getSelectionRange: () => SelectionRange | null
  setSelectionRange: (range: SelectionRange) => void
  clear: () => void
  focus: () => void
  beginCommandQuery: () => void
  endCommandQuery: () => void
  removeCommandQuery: () => void
  insertFileTag: (relativePath: string) => void
  insertFileTagAtSelection: (relativePath: string) => void
  completeAtQuery: (query: string) => void
  insertSkillTag: (skillName: string) => void
  insertThreadTag: (threadId: string, title: string, projectId?: string) => void
  insertThreadTagAtSelection: (threadId: string, title: string, projectId?: string) => void
  insertProjectTag: (projectId: string, name: string) => void
  insertBrowserTag: (family: BrowserFamily) => void
  insertPluginTag: (pluginKey: string, name: string) => void
  /** Replace editor content from stored draft data. */
  setContent: (content: RichInputContent) => void
  /** Replace editor content with plain text (used for composer prefill). */
  setPlainText: (text: string) => void
}

export interface ComposerSubmitOptions {
  invertFollowUp?: boolean
}

interface RichInputAreaProps {
  disabled?: boolean
  placeholder?: string
  suggestion?: string | null
  suggestionHint?: string
  onAcceptSuggestion?: () => void
  onDismissSuggestion?: () => void
  /**
   * `minimal` strips the chrome for composer surfaces that draw their own frame;
   * `inline` also collapses the vertical footprint to fit a decision row.
   */
  chrome?: 'default' | 'minimal' | 'inline'
  suppressSubmit?: boolean
  voiceOrigin?: string
  onToggleModeShortcut?: () => void
  onHistoryNavigate?: (direction: 'previous' | 'next') => boolean
  historyNavigationActive?: boolean
  onSubmit: (options?: ComposerSubmitOptions) => void
  /** Omitted on welcome screen (no @ popover). */
  onAtQuery?: (query: string | null) => void
  onSlashQuery?: (query: string | null) => void
  onCommandQuery?: (query: string | null) => void
  onSkillQuery?: (query: string | null) => void
  onContentChange?: () => void
  onSelectionChange?: (range: SelectionRange | null) => void
  onFocusChange?: (focused: boolean) => void
  onPasteImage?: (file: File) => void
  onPasteText?: (text: string) => boolean
  onPasteTextOversized?: () => void
  refCatalog?: ComposerRefCatalog
}

/** Same linearization as textBeforeCaretForTriggers (tags = one boundary char). */
function linearizeForTriggers(root: HTMLElement): string {
  let out = ''
  const walk = (node: Node): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      out += node.textContent ?? ''
      return
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return
    const el = node as HTMLElement
    if (el.tagName === 'STYLE' || el.tagName === 'SCRIPT') {
      return
    }
    if (isRefElement(el)) {
      out += ' '
      return
    }
    if (el.tagName === 'BR') {
      out += '\n'
      return
    }
    for (const c of Array.from(el.childNodes)) {
      walk(c)
    }
  }
  for (const c of Array.from(root.childNodes)) {
    walk(c)
  }
  return out
}

function textBeforeCaretForTriggers(root: HTMLElement): string {
  const sel = window.getSelection()
  if (!sel || sel.rangeCount === 0) return ''
  const range = sel.getRangeAt(0)
  if (!root.contains(range.startContainer)) return ''
  const endRange = range.cloneRange()
  endRange.selectNodeContents(root)
  endRange.setEnd(range.startContainer, range.startOffset)
  const frag = endRange.cloneContents()
  const div = document.createElement('div')
  div.appendChild(frag)
  return linearizeForTriggers(div)
}

function linearLengthOfNode(node: Node): number {
  if (node.nodeType === Node.TEXT_NODE) {
    return (node.textContent ?? '').length
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return 0
  const el = node as HTMLElement
  if (el.tagName === 'STYLE' || el.tagName === 'SCRIPT') return 0
  if (isRefElement(el) || el.tagName === 'BR') {
    return 1
  }

  let total = 0
  for (const child of Array.from(node.childNodes)) {
    total += linearLengthOfNode(child)
  }
  return total
}

function linearOffsetFromPoint(root: HTMLElement, node: Node, offset: number): number | null {
  if (!root.contains(node) && root !== node) return null
  const range = document.createRange()
  try {
    range.selectNodeContents(root)
    range.setEnd(node, offset)
  } catch {
    return null
  }
  const frag = range.cloneContents()
  const div = document.createElement('div')
  div.appendChild(frag)
  return linearizeForTriggers(div).length
}

function locateLinearBoundary(root: HTMLElement, target: number): { node: Node; offset: number } {
  const totalLength = linearLengthOfNode(root)
  const clamped = Math.max(0, Math.min(target, totalLength))

  function walk(parent: Node, startPos: number): { found: { node: Node; offset: number } | null; nextPos: number } {
    let pos = startPos
    const children = Array.from(parent.childNodes)
    for (let index = 0; index < children.length; index += 1) {
      const child = children[index]!
      if (clamped === pos) {
        return { found: { node: parent, offset: index }, nextPos: pos }
      }

      if (child.nodeType === Node.TEXT_NODE) {
        const len = (child.textContent ?? '').length
        if (clamped <= pos + len) {
          return { found: { node: child, offset: clamped - pos }, nextPos: clamped }
        }
        pos += len
        continue
      }

      if (child.nodeType === Node.ELEMENT_NODE) {
        const el = child as HTMLElement
        if (el.tagName === 'STYLE' || el.tagName === 'SCRIPT') {
          continue
        }
        if (isRefElement(el) || el.tagName === 'BR') {
          pos += 1
          if (clamped === pos) {
            return { found: { node: parent, offset: index + 1 }, nextPos: pos }
          }
          continue
        }

        const nested = walk(child, pos)
        if (nested.found) return nested
        pos = nested.nextPos
      }
    }

    if (clamped === pos) {
      return { found: { node: parent, offset: children.length }, nextPos: pos }
    }
    return { found: null, nextPos: pos }
  }

  const located = walk(root, 0).found
  return located ?? { node: root, offset: root.childNodes.length }
}

function walkToLinearOffset(
  root: HTMLElement,
  target: number
): { node: Node; offset: number } | null {
  let pos = 0
  function walk(node: Node): { node: Node; offset: number } | null {
    if (node.nodeType === Node.TEXT_NODE) {
      const len = (node.textContent ?? '').length
      if (pos + len >= target) {
        return { node, offset: target - pos }
      }
      pos += len
      return null
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return null
    const el = node as HTMLElement
    if (el.tagName === 'STYLE' || el.tagName === 'SCRIPT') {
      return null
    }
    if (isRefElement(el)) {
      if (pos + 1 >= target) {
        return { node: el, offset: 0 }
      }
      pos += 1
      return null
    }
    if (el.tagName === 'BR') {
      if (pos + 1 >= target) {
        return { node: el, offset: 0 }
      }
      pos += 1
      return null
    }
    for (const c of Array.from(node.childNodes)) {
      const r = walk(c)
      if (r) return r
    }
    return null
  }
  return walk(root)
}

function parseAtQuery(beforeCaret: string): { fullMatch: string; query: string } | null {
  const m = /(?:^|[\s\n])@([^\s@]*)$/.exec(beforeCaret)
  if (!m) return null
  return { fullMatch: m[0], query: m[1] }
}

function parseSlashQuery(beforeCaret: string): { fullMatch: string; query: string } | null {
  const m = /(?:^|[\s\n])\/([^\s/]*)$/.exec(beforeCaret)
  if (!m) return null
  return { fullMatch: m[0], query: m[1] }
}

function parseSkillQuery(beforeCaret: string): { fullMatch: string; query: string } | null {
  const m = /(?:^|[\s\n])\$([^\s$]*)$/.exec(beforeCaret)
  if (!m) return null
  return { fullMatch: m[0], query: m[1] }
}

function isImeConfirmKey(
  e: ReactKeyboardEvent<HTMLDivElement>,
  compositionActive: boolean,
  compositionJustEnded: boolean
): boolean {
  const nativeEvent = e.nativeEvent as KeyboardEvent & { keyCode?: number }
  return (
    compositionActive ||
    compositionJustEnded ||
    nativeEvent.isComposing === true ||
    nativeEvent.keyCode === 229
  )
}

function parseSkillMarkersFromText(text: string, catalog: ComposerRefCatalog): ComposerDraftSegment[] {
  return parseComposerTextWithCatalog(text, catalog)
}

// Editing commands keep programmatic changes on the browser's undo stack.
function replaceRangeUndoably(editor: HTMLElement, range: Range, content?: DocumentFragment): void {
  editor.focus()
  const selection = window.getSelection()
  if (!selection) return
  const total = linearLengthOfNode(editor)
  const placeholder = total === 1 ? editor.querySelector('br') : null
  const following = total - (linearOffsetFromPoint(editor, range.endContainer, range.endOffset) ?? total)
  selection.removeAllRanges()
  selection.addRange(range)
  if (content?.hasChildNodes()) {
    const holder = document.createElement('div')
    holder.appendChild(content)
    document.execCommand('insertHTML', false, holder.innerHTML)
  } else if (!range.collapsed) {
    document.execCommand('delete')
  }
  // Chromium can remove an empty editor's placeholder BR while inserting content.
  const remaining = placeholder && !editor.contains(placeholder) ? 0 : following
  const caret = locateLinearBoundary(editor, linearLengthOfNode(editor) - remaining)
  selection.collapse(caret.node, caret.offset)
}

export const RichInputArea = forwardRef(function RichInputArea(
  {
    disabled,
    placeholder = PLACEHOLDER,
    suggestion,
    suggestionHint,
    onAcceptSuggestion,
    onDismissSuggestion,
    chrome = 'default',
    suppressSubmit,
    voiceOrigin,
    onToggleModeShortcut,
    onHistoryNavigate,
    historyNavigationActive = false,
    onSubmit,
    onAtQuery,
    onSlashQuery,
    onCommandQuery,
    onSkillQuery,
    onContentChange,
    onSelectionChange,
    onFocusChange,
    onPasteImage,
    onPasteText,
    onPasteTextOversized,
    refCatalog = EMPTY_REF_CATALOG
  }: RichInputAreaProps,
  ref: ForwardedRef<RichInputAreaHandle>
) {
    const editorRef = useRef<HTMLDivElement>(null)
    const lastSelectionRangeRef = useRef<SelectionRange | null>(null)
    const commandQueryRangeRef = useRef<SelectionRange | null>(null)
    const compositionActiveRef = useRef(false)
    const compositionJustEndedRef = useRef(false)
    const compositionResetTimerRef = useRef<number | null>(null)
    const [showPh, setShowPh] = useState(true)
    const dictationChangedRef = useRef<() => void>(() => {})
    const dictationRef = useRef<RichInputDictation | null>(null)
    dictationRef.current ??= new RichInputDictation({
      editor: () => editorRef.current,
      isComposing: () => compositionActiveRef.current,
      changed: () => dictationChangedRef.current()
    })
    const dictation = dictationRef.current
    useEffect(() => () => dictation.dispose(), [dictation])
    useSkillRefIcons(editorRef)

    const clearCompositionJustEndedTimer = useCallback((): void => {
      if (compositionResetTimerRef.current == null) return
      window.clearTimeout(compositionResetTimerRef.current)
      compositionResetTimerRef.current = null
    }, [])

    useEffect(() => {
      return () => {
        clearCompositionJustEndedTimer()
      }
    }, [clearCompositionJustEndedTimer])

    const syncEmpty = useCallback(() => {
      const el = editorRef.current
      if (!el) return
      const t = el.textContent?.replace(/\u00a0/g, ' ').trim() ?? ''
      const hasTags = el.querySelector(REF_SELECTOR) !== null
      setShowPh(!t && !hasTags)
    }, [])

    const adjustHeight = useCallback((): void => {
      const el = editorRef.current
      if (!el) return
      // Setting height to 'auto' to measure scrollHeight collapses the overflow
      // and snaps scrollTop to 0. Preserve it across the measurement so committing
      // an IME composition (input → adjustHeight) doesn't jump the editor to the top.
      const prevScrollTop = el.scrollTop
      el.style.height = 'auto'
      const lineHeight = parseInt(getComputedStyle(el).lineHeight) || 20
      const maxHeight = lineHeight * MAX_ROWS + 24
      el.style.height = `${Math.min(el.scrollHeight, maxHeight)}px`
      el.scrollTop = prevScrollTop
    }, [])

    const getText = useCallback((): string => {
      const el = editorRef.current
      if (!el) return ''
      return serializeEditor(el).slice(0, MAX_TEXT_LEN)
    }, [])

    const getSegments = useCallback((): ComposerDraftSegment[] => {
      const el = editorRef.current
      if (!el) return []
      return collectComposerDraftSegments(el)
    }, [])

    const readSelectionRange = useCallback((): SelectionRange | null => {
      const el = editorRef.current
      const sel = window.getSelection()
      if (!el || !sel || sel.rangeCount === 0) return null
      const range = sel.getRangeAt(0)
      if (!el.contains(range.startContainer) || !el.contains(range.endContainer)) return null

      const start = linearOffsetFromPoint(el, range.startContainer, range.startOffset)
      const end = linearOffsetFromPoint(el, range.endContainer, range.endOffset)
      if (start == null || end == null) return null
      return { start, end }
    }, [])

    const getSelectionRange = useCallback((): SelectionRange | null => {
      const current = readSelectionRange()
      if (current) {
        lastSelectionRangeRef.current = current
        return current
      }
      return lastSelectionRangeRef.current
    }, [readSelectionRange])

    const captureSelectionRange = useCallback((): void => {
      const current = readSelectionRange()
      if (current) {
        lastSelectionRangeRef.current = current
      }
      onSelectionChange?.(current)
    }, [onSelectionChange, readSelectionRange])

    const setSelectionRange = useCallback((range: SelectionRange): void => {
      const el = editorRef.current
      if (!el) return

      const totalLength = linearLengthOfNode(el)
      const start = Math.max(0, Math.min(range.start, totalLength))
      const end = Math.max(start, Math.min(range.end, totalLength))
      const startLoc = locateLinearBoundary(el, start)
      const endLoc = locateLinearBoundary(el, end)
      const nextRange = document.createRange()

      try {
        nextRange.setStart(startLoc.node, startLoc.offset)
        nextRange.setEnd(endLoc.node, endLoc.offset)
      } catch {
        const fallback = locateLinearBoundary(el, totalLength)
        nextRange.setStart(fallback.node, fallback.offset)
        nextRange.setEnd(fallback.node, fallback.offset)
      }

      el.focus()
      const sel = window.getSelection()
      sel?.removeAllRanges()
      sel?.addRange(nextRange)
      lastSelectionRangeRef.current = { start, end }
      onSelectionChange?.({ start, end })
    }, [onSelectionChange])

    const clear = useCallback((): void => {
      const el = editorRef.current
      if (!el) return
      dictation.freeze()
      el.innerHTML = ''
      onAtQuery?.(null)
      onSlashQuery?.(null)
      commandQueryRangeRef.current = null
      onCommandQuery?.(null)
      onSkillQuery?.(null)
      setShowPh(true)
      adjustHeight()
      lastSelectionRangeRef.current = { start: 0, end: 0 }
      onSelectionChange?.({ start: 0, end: 0 })
      onContentChange?.()
    }, [adjustHeight, dictation, onAtQuery, onCommandQuery, onContentChange, onSelectionChange, onSkillQuery, onSlashQuery])

    const focusEditor = useCallback((): void => {
      editorRef.current?.focus()
    }, [])

    const endCommandQuery = useCallback((): void => {
      commandQueryRangeRef.current = null
      onCommandQuery?.(null)
    }, [onCommandQuery])

    const beginCommandQuery = useCallback((): void => {
      const el = editorRef.current
      if (!el) return

      const totalLength = linearLengthOfNode(el)
      const storedSelection = getSelectionRange() ?? { start: totalLength, end: totalLength }
      const caret = storedSelection.end
      const collapsedSelection = { start: caret, end: caret }
      commandQueryRangeRef.current = collapsedSelection
      setSelectionRange(collapsedSelection)
      onAtQuery?.(null)
      onSlashQuery?.(null)
      onSkillQuery?.(null)
      onCommandQuery?.('')
    }, [
      getSelectionRange,
      onAtQuery,
      onCommandQuery,
      onSkillQuery,
      onSlashQuery,
      setSelectionRange
    ])

    const syncCommandQuery = useCallback((): void => {
      const activeRange = commandQueryRangeRef.current
      const el = editorRef.current
      if (!activeRange || !el) return
      const selection = readSelectionRange()
      if (!selection) {
        endCommandQuery()
        return
      }
      if (selection.start !== selection.end) {
        if (selection.start !== activeRange.start || selection.end !== activeRange.end) {
          endCommandQuery()
        }
        return
      }
      if (selection.end < activeRange.start) {
        endCommandQuery()
        return
      }
      const query = linearizeForTriggers(el).slice(activeRange.start, selection.end)
      if (/\s|[/@$]/.test(query)) {
        endCommandQuery()
        return
      }
      commandQueryRangeRef.current = { start: activeRange.start, end: selection.end }
      onCommandQuery?.(query)
    }, [endCommandQuery, onCommandQuery, readSelectionRange])

    const queryRange = useCallback(
      (parsed: { fullMatch: string; query: string }, trigger: '@' | '/' | '$'): SelectionRange | null => {
        const el = editorRef.current
        if (!el) return null
        const before = textBeforeCaretForTriggers(el)
        const endLinear = before.length
        const leadingWs = parsed.fullMatch.length > 0 && parsed.fullMatch[0] !== trigger ? 1 : 0
        const startLinear = endLinear - parsed.fullMatch.length + leadingWs
        return { start: startLinear, end: endLinear }
      },
      []
    )

    const replaceLinearRangeWithRef = useCallback(
      (kind: RefType, value: string, targetRange: SelectionRange, title?: string, leadingSpace = false, projectId?: string): void => {
        const el = editorRef.current
        if (!el) return
        const startLoc = locateLinearBoundary(el, targetRange.start)
        const endLoc = locateLinearBoundary(el, targetRange.end)
        const range = document.createRange()
        try {
          range.setStart(startLoc.node, startLoc.offset)
          range.setEnd(endLoc.node, endLoc.offset)
        } catch {
          return
        }
        const frag = document.createDocumentFragment()
        if (leadingSpace) frag.appendChild(document.createTextNode(' '))
        frag.appendChild(createRefSpan(kind, value, title, projectId))
        frag.appendChild(document.createTextNode('\u00a0'))
        replaceRangeUndoably(el, range, frag)
        captureSelectionRange()
        commandQueryRangeRef.current = null
        onAtQuery?.(null)
        onSlashQuery?.(null)
        onCommandQuery?.(null)
        onSkillQuery?.(null)
        syncEmpty()
        adjustHeight()
        onContentChange?.()
      },
      [adjustHeight, captureSelectionRange, onAtQuery, onCommandQuery, onContentChange, onSkillQuery, onSlashQuery, syncEmpty]
    )

    const replaceQueryRangeWithRef = useCallback(
      (kind: RefType, value: string, parsed: { fullMatch: string; query: string }, trigger: '@' | '/' | '$', title?: string, projectId?: string): void => {
        const targetRange = queryRange(parsed, trigger)
        if (!targetRange) return
        replaceLinearRangeWithRef(kind, value, targetRange, title, false, projectId)
      },
      [queryRange, replaceLinearRangeWithRef]
    )

    const removeLinearRange = useCallback(
      (targetRange: SelectionRange): void => {
        const el = editorRef.current
        if (!el) return
        const startLoc = walkToLinearOffset(el, targetRange.start)
        const endLoc = walkToLinearOffset(el, targetRange.end)
        if (!startLoc || !endLoc) return
        const range = document.createRange()
        try {
          range.setStart(startLoc.node, startLoc.offset)
          range.setEnd(endLoc.node, endLoc.offset)
        } catch {
          return
        }
        replaceRangeUndoably(el, range)
        commandQueryRangeRef.current = null
        onAtQuery?.(null)
        onSlashQuery?.(null)
        onCommandQuery?.(null)
        onSkillQuery?.(null)
        syncEmpty()
        adjustHeight()
        captureSelectionRange()
        onContentChange?.()
      },
      [adjustHeight, captureSelectionRange, onAtQuery, onCommandQuery, onContentChange, onSkillQuery, onSlashQuery, syncEmpty]
    )

    const removeCommandQuery = useCallback((): void => {
      const activeRange = commandQueryRangeRef.current
      if (activeRange) {
        removeLinearRange(activeRange)
        return
      }
      const el = editorRef.current
      if (!el) return
      const parsed = parseSlashQuery(textBeforeCaretForTriggers(el))
      if (!parsed) return
      const targetRange = queryRange(parsed, '/')
      if (targetRange) removeLinearRange(targetRange)
    }, [queryRange, removeLinearRange])

    const insertFileTag = useCallback(
      (relativePath: string): void => {
        const el = editorRef.current
        if (!el) return
        const before = textBeforeCaretForTriggers(el)
        const parsed = parseAtQuery(before)
        if (!parsed) return
        replaceQueryRangeWithRef('file', relativePath, parsed, '@')
      },
      [replaceQueryRangeWithRef]
    )

    const completeAtQuery = useCallback(
      (query: string): void => {
        const el = editorRef.current
        if (!el) return
        const parsed = parseAtQuery(textBeforeCaretForTriggers(el))
        const targetRange = parsed ? queryRange(parsed, '@') : null
        if (!targetRange) return
        const startLoc = locateLinearBoundary(el, targetRange.start)
        const endLoc = locateLinearBoundary(el, targetRange.end)
        const range = document.createRange()
        range.setStart(startLoc.node, startLoc.offset)
        range.setEnd(endLoc.node, endLoc.offset)
        const frag = document.createDocumentFragment()
        frag.appendChild(document.createTextNode(`@${query}`))
        replaceRangeUndoably(el, range, frag)
        captureSelectionRange()
        onAtQuery?.(query)
        syncEmpty()
        adjustHeight()
        onContentChange?.()
      },
      [adjustHeight, captureSelectionRange, onAtQuery, onContentChange, queryRange, syncEmpty]
    )

    const insertThreadTag = useCallback(
      (threadId: string, title: string, projectId?: string): void => {
        const el = editorRef.current
        if (!el) return
        const parsed = parseAtQuery(textBeforeCaretForTriggers(el))
        if (!parsed) return
        replaceQueryRangeWithRef('thread', threadId, parsed, '@', title, projectId)
      },
      [replaceQueryRangeWithRef]
    )

    const insertProjectTag = useCallback(
      (projectId: string, name: string): void => {
        const el = editorRef.current
        if (!el) return
        const parsed = parseAtQuery(textBeforeCaretForTriggers(el))
        if (!parsed) return
        replaceQueryRangeWithRef('project', projectId, parsed, '@', name)
      },
      [replaceQueryRangeWithRef]
    )

    const insertBrowserTag = useCallback(
      (family: BrowserFamily): void => {
        const el = editorRef.current
        if (!el) return
        const parsed = parseAtQuery(textBeforeCaretForTriggers(el))
        if (!parsed) return
        replaceQueryRangeWithRef('browser', family, parsed, '@')
      },
      [replaceQueryRangeWithRef]
    )

    const insertPluginTag = useCallback(
      (pluginKey: string, name: string): void => {
        const el = editorRef.current
        if (!el) return
        const parsed = parseAtQuery(textBeforeCaretForTriggers(el))
        if (!parsed) return
        replaceQueryRangeWithRef('plugin', pluginKey, parsed, '@', name)
      },
      [replaceQueryRangeWithRef]
    )

    const { insertFileTagAtSelection, insertThreadTagAtSelection } = useRichInputSelectionReferences({
      editorRef,
      disabled,
      getSelectionRange,
      linearize: linearizeForTriggers,
      replaceRange: replaceLinearRangeWithRef
    })

    const insertSkillTag = useCallback(
      (skillName: string): void => {
        const el = editorRef.current
        if (!el) return
        const name = skillName.trim().replace(/^\/+/, '')
        if (!name) return
        const activeRange = commandQueryRangeRef.current
        if (activeRange) {
          replaceLinearRangeWithRef('skill', name, activeRange)
          return
        }
        const before = textBeforeCaretForTriggers(el)
        const parsed = parseSkillQuery(before) ?? parseSlashQuery(before)
        if (!parsed) return
        replaceQueryRangeWithRef('skill', name, parsed, before.endsWith(`$${parsed.query}`) ? '$' : '/')
      },
      [replaceLinearRangeWithRef, replaceQueryRangeWithRef]
    )

    const setPlainText = useCallback(
      (text: string): void => {
        const el = editorRef.current
        if (!el) return
        dictation.freeze()
        el.textContent = text
        commandQueryRangeRef.current = null
        onAtQuery?.(null)
        onSlashQuery?.(null)
        onCommandQuery?.(null)
        onSkillQuery?.(null)
        syncEmpty()
        adjustHeight()
        lastSelectionRangeRef.current = {
          start: text.length,
          end: text.length
        }
        onSelectionChange?.({
          start: text.length,
          end: text.length
        })
        onContentChange?.()
      },
      [adjustHeight, dictation, onAtQuery, onCommandQuery, onContentChange, onSelectionChange, onSkillQuery, onSlashQuery, syncEmpty]
    )

    const setStructuredContent = useCallback(
      (segments: ComposerDraftSegment[]): void => {
        const el = editorRef.current
        if (!el) return
        dictation.freeze()
        replaceEditorContentFromSegments(el, segments)
        if (serializeEditor(el).length > MAX_TEXT_LEN) {
          truncateEditorDomToSerializedLength(el, MAX_TEXT_LEN)
        }
        commandQueryRangeRef.current = null
        onAtQuery?.(null)
        onSlashQuery?.(null)
        onCommandQuery?.(null)
        onSkillQuery?.(null)
        syncEmpty()
        adjustHeight()
        const contentLength = linearLengthOfNode(el)
        lastSelectionRangeRef.current = {
          start: contentLength,
          end: contentLength
        }
        onSelectionChange?.({
          start: contentLength,
          end: contentLength
        })
        onContentChange?.()
      },
      [adjustHeight, dictation, onAtQuery, onCommandQuery, onContentChange, onSelectionChange, onSkillQuery, onSlashQuery, syncEmpty]
    )

    // `segments` is the whole content, not a set of annotations on `text`: when it is
    // present the text is ignored, so a caller that supplies both must make the segments
    // cover every character. `text` alone is parsed against the ref catalog instead.
    const setContent = useCallback(
      (content: RichInputContent): void => {
        const normalized =
          typeof content === 'string'
            ? { text: content }
            : content
        const segments =
          Array.isArray(normalized.segments) && normalized.segments.length > 0
            ? normalized.segments
            : parseComposerTextWithCatalog(normalized.text ?? '', refCatalog)
        setStructuredContent(segments)
      },
      [refCatalog, setStructuredContent]
    )

    usePetEditorBridge(editorRef, { getText, setText: setContent, submit: onSubmit, enabled: !disabled && !suppressSubmit, voiceOrigin })

    useImperativeHandle(
      ref,
      () => ({
        getText,
        getSegments,
        getSelectionRange,
        setSelectionRange,
        clear,
        focus: focusEditor,
        beginCommandQuery,
        endCommandQuery,
        removeCommandQuery,
        insertFileTag,
        insertFileTagAtSelection,
        completeAtQuery,
        insertSkillTag,
        insertThreadTag,
        insertThreadTagAtSelection,
        insertProjectTag,
        insertBrowserTag,
        insertPluginTag,
        setContent,
        setPlainText,
        beginDictation: (start) => dictation.beginDictation(start),
        setDictationVisible: (visible: boolean) => dictation.setDictationVisible(visible),
        hasDraftContent: () => dictation.hasDraftContent(),
        updateDictation: (text: string) => dictation.updateDictation(text),
        finishDictation: (text: string) => dictation.finishDictation(text),
        cancelDictation: () => dictation.cancelDictation(),
        releaseDictation: () => dictation.releaseDictation()
      }),
      [
        dictation,
        getText,
        getSegments,
        getSelectionRange,
        setSelectionRange,
        clear,
        focusEditor,
        beginCommandQuery,
        endCommandQuery,
        removeCommandQuery,
        insertFileTag,
        insertFileTagAtSelection,
        completeAtQuery,
        insertSkillTag,
        insertThreadTag,
        insertThreadTagAtSelection,
        insertProjectTag,
        insertBrowserTag,
        insertPluginTag,
        setContent,
        setPlainText
      ]
    )

    useEffect(() => {
      syncEmpty()
    }, [syncEmpty])

    const emitTriggerQueries = useCallback((): void => {
      const el = editorRef.current
      if (!el) return
      const before = textBeforeCaretForTriggers(el)
      const atParsed = parseAtQuery(before)
      const slashParsed = parseSlashQuery(before)
      const skillParsed = parseSkillQuery(before)
      if (atParsed && slashParsed) {
        const atStart = before.length - atParsed.fullMatch.length
        const slashStart = before.length - slashParsed.fullMatch.length
        if (atStart > slashStart) {
          onAtQuery?.(atParsed.query)
          onSlashQuery?.(null)
          onSkillQuery?.(null)
        } else {
          onAtQuery?.(null)
          onSlashQuery?.(slashParsed.query)
          onSkillQuery?.(null)
        }
        return
      }
      if (skillParsed && slashParsed) {
        const skillStart = before.length - skillParsed.fullMatch.length
        const slashStart = before.length - slashParsed.fullMatch.length
        if (skillStart > slashStart) {
          onAtQuery?.(null)
          onSlashQuery?.(null)
          onSkillQuery?.(skillParsed.query)
        } else {
          onAtQuery?.(null)
          onSlashQuery?.(slashParsed.query)
          onSkillQuery?.(null)
        }
        return
      }
      if (atParsed && skillParsed) {
        const atStart = before.length - atParsed.fullMatch.length
        const skillStart = before.length - skillParsed.fullMatch.length
        if (atStart > skillStart) {
          onAtQuery?.(atParsed.query)
          onSlashQuery?.(null)
          onSkillQuery?.(null)
        } else {
          onAtQuery?.(null)
          onSlashQuery?.(null)
          onSkillQuery?.(skillParsed.query)
        }
        return
      }
      if (atParsed) {
        onAtQuery?.(atParsed.query)
        onSlashQuery?.(null)
        onSkillQuery?.(null)
        return
      }
      if (slashParsed) {
        onAtQuery?.(null)
        onSlashQuery?.(slashParsed.query)
        onSkillQuery?.(null)
        return
      }
      if (skillParsed) {
        onAtQuery?.(null)
        onSlashQuery?.(null)
        onSkillQuery?.(skillParsed.query)
        return
      }
      onAtQuery?.(null)
      onSlashQuery?.(null)
      onSkillQuery?.(null)
    }, [onAtQuery, onSkillQuery, onSlashQuery])

    const onInput = useCallback((): void => {
      dictation.freeze()
      syncEmpty()
      adjustHeight()
      syncCommandQuery()
      emitTriggerQueries()
      captureSelectionRange()
      onContentChange?.()
      const el = editorRef.current
      if (el && serializeEditor(el).length > MAX_TEXT_LEN) {
        truncateEditorDomToSerializedLength(el, MAX_TEXT_LEN)
        syncEmpty()
        adjustHeight()
        syncCommandQuery()
        emitTriggerQueries()
        captureSelectionRange()
        onContentChange?.()
      }
    }, [adjustHeight, captureSelectionRange, dictation, emitTriggerQueries, onContentChange, syncCommandQuery, syncEmpty])

    dictationChangedRef.current = () => {
      syncEmpty()
      adjustHeight()
      captureSelectionRange()
      onContentChange?.()
    }

    const captureSelectionAndSyncCommandQuery = useCallback((): void => {
      captureSelectionRange()
      syncCommandQuery()
    }, [captureSelectionRange, syncCommandQuery])

    const onKeyDown = useCallback(
      (e: ReactKeyboardEvent<HTMLDivElement>): void => {
        if (suggestion && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && !compositionActiveRef.current) {
          if (e.key === 'Tab') {
            e.preventDefault()
            onAcceptSuggestion?.()
            return
          }
          if (e.key === 'Escape') {
            e.preventDefault()
            onDismissSuggestion?.()
            return
          }
        }
        if (e.key === 'Tab' && e.shiftKey) {
          if (onToggleModeShortcut) {
            e.preventDefault()
            onToggleModeShortcut()
          }
          return
        }
        if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && onHistoryNavigate) {
          const hasModifier = e.altKey || e.ctrlKey || e.metaKey || e.shiftKey
          const el = editorRef.current
          const selection = readSelectionRange()
          if (!hasModifier && el && selection && selection.start === selection.end) {
            const content = serializeEditor(el)
            const linearLength = linearLengthOfNode(el)
            const isSingleLine = !content.includes('\n')
            const atStart = selection.start === 0
            const atEnd = selection.end === linearLength
            const shouldOfferHistory = historyNavigationActive ||
              isSingleLine ||
              (e.key === 'ArrowUp' ? atStart : atEnd)
            if (shouldOfferHistory) {
              const handled = onHistoryNavigate(e.key === 'ArrowUp' ? 'previous' : 'next')
              if (handled) {
                e.preventDefault()
                return
              }
            }
          }
        }
        if (e.key === 'Enter' && !e.shiftKey) {
          if (isImeConfirmKey(e, compositionActiveRef.current, compositionJustEndedRef.current)) {
            compositionJustEndedRef.current = false
            clearCompositionJustEndedTimer()
            return
          }
          e.preventDefault()
          const invertFollowUp = (e.ctrlKey || e.metaKey) && !e.altKey
          if (suppressSubmit || (invertFollowUp && e.repeat)) return
          if (!disabled) onSubmit({ invertFollowUp })
          return
        }
        if (e.key === 'Backspace') {
          const sel = window.getSelection()
          if (!sel || !sel.isCollapsed || !editorRef.current) return
          const range = sel.getRangeAt(0)
          const { startContainer, startOffset } = range
          if (startContainer.nodeType === Node.TEXT_NODE && startOffset === 0) {
            const prev = startContainer.previousSibling
            const removal = document.createRange()
            if (prev && prev.nodeType === Node.TEXT_NODE && (prev.textContent === '\u00a0' || prev.textContent === ' ')) {
              const beforeSpace = prev.previousSibling
              if (beforeSpace && isRefElement(beforeSpace)) {
                e.preventDefault()
                removal.setStartBefore(beforeSpace)
                removal.setEndAfter(prev)
                replaceRangeUndoably(editorRef.current, removal)
                return
              }
            }
            if (prev && isRefElement(prev)) {
              e.preventDefault()
              removal.selectNode(prev)
              replaceRangeUndoably(editorRef.current, removal)
            }
          }
        }
      },
      [
        clearCompositionJustEndedTimer,
        disabled,
        historyNavigationActive,
        onHistoryNavigate,
        onInput,
        onSubmit,
        onAcceptSuggestion,
        onDismissSuggestion,
        suggestion,
        onToggleModeShortcut,
        readSelectionRange,
        suppressSubmit
      ]
    )

    const onCompositionStart = useCallback((): void => {
      clearCompositionJustEndedTimer()
      compositionActiveRef.current = true
      compositionJustEndedRef.current = false
      dictation.freeze()
    }, [clearCompositionJustEndedTimer, dictation])

    const onCompositionEnd = useCallback((): void => {
      compositionActiveRef.current = false
      compositionJustEndedRef.current = true
      clearCompositionJustEndedTimer()
      compositionResetTimerRef.current = window.setTimeout(() => {
        compositionJustEndedRef.current = false
        compositionResetTimerRef.current = null
      }, 0)
      dictation.compositionEnded()
    }, [clearCompositionJustEndedTimer, dictation])

    const insertClipboardSegmentsAtCaret = useCallback(
      (segments: ComposerDraftSegment[]): void => {
        const editor = editorRef.current
        if (!editor) return
        const sel = window.getSelection()
        if (!sel || sel.rangeCount === 0) return
        const range = sel.getRangeAt(0)
        if (!editor.contains(range.startContainer)) return
        replaceRangeUndoably(editor, range, buildEditorFragmentFromSegments(segments, { addSpacers: true }))
        onInput()
      },
      [onInput]
    )

    const onEditorClick = useCallback(
      (e: React.MouseEvent<HTMLDivElement>): void => {
        const target = e.target
        if (!(target instanceof Element)) return
        const removeIcon = target.closest('.dc-ref-icon-remove')
        if (!removeIcon) return
        const tag = removeIcon.closest('[data-ref-type]')
        if (!(tag instanceof HTMLElement)) return
        const editor = editorRef.current
        if (!editor) return
        e.preventDefault()
        e.stopPropagation()
        const next = tag.nextSibling
        const prev = tag.previousSibling
        const isSpacer = (node: ChildNode | null): node is ChildNode =>
          node?.nodeType === Node.TEXT_NODE && (node.textContent === '\u00a0' || node.textContent === ' ')
        const removal = document.createRange()
        removal.setStartBefore(!isSpacer(next) && isSpacer(prev) ? prev : tag)
        removal.setEndAfter(isSpacer(next) ? next : tag)
        replaceRangeUndoably(editor, removal)
      },
      []
    )

    const onCopyOrCut = useCallback(
      (e: React.ClipboardEvent<HTMLDivElement>, cut: boolean): void => {
        const editor = editorRef.current
        const sel = window.getSelection()
        if (!editor || !sel || sel.rangeCount === 0 || sel.isCollapsed) return
        const range = sel.getRangeAt(0)
        if (!editor.contains(range.commonAncestorContainer)) return
        const container = document.createElement('div')
        container.appendChild(range.cloneContents())
        const segments = collectComposerDraftSegments(container)
        const plainText = stringifyComposerDraftSegments(segments)
        e.preventDefault()
        e.clipboardData.setData('text/plain', plainText)
        e.clipboardData.setData(RICH_REFS_CLIPBOARD_MIME, JSON.stringify({ version: 1, segments }))
        if (cut) replaceRangeUndoably(editor, range)
      },
      []
    )

    const onPaste = useCallback(
      (e: React.ClipboardEvent<HTMLDivElement>): void => {
        const items = Array.from(e.clipboardData.items)
        const imageItem = items.find((it) => it.type.startsWith('image/'))
        if (imageItem && onPasteImage) {
          e.preventDefault()
          const file = imageItem.getAsFile()
          if (file) onPasteImage(file)
          return
        }
        const richPayload = e.clipboardData.getData(RICH_REFS_CLIPBOARD_MIME)
        if (richPayload.trim().length > 0) {
          try {
            const parsed = JSON.parse(richPayload) as { segments?: ComposerDraftSegment[] }
            const segments = Array.isArray(parsed.segments) ? parsed.segments : []
            if (segments.length > 0) {
              e.preventDefault()
              insertClipboardSegmentsAtCaret(segments)
              return
            }
          } catch {
            // Ignore malformed payload and fall back to plain text.
          }
        }
        const pasted = e.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n')
        if (pasted.length >= 5_000 && onPasteText?.(pasted)) {
          e.preventDefault()
          return
        }
        if (pasted.length > MAX_TEXT_LEN) {
          e.preventDefault()
          const truncated = pasted.slice(0, MAX_TEXT_LEN)
          const segments = parseSkillMarkersFromText(truncated, refCatalog)
          insertClipboardSegmentsAtCaret(segments)
          onPasteTextOversized?.()
          return
        }
        e.preventDefault()
        const segments = parseSkillMarkersFromText(pasted, refCatalog)
        insertClipboardSegmentsAtCaret(segments)
      },
      [insertClipboardSegmentsAtCaret, onPasteImage, onPasteText, onPasteTextOversized, refCatalog]
    )

    return (
      <div style={{ position: 'relative', flex: 1, minWidth: 0 }}>
        <style>{`
          .rich-input-area[data-empty="true"]:before {
            content: attr(data-placeholder);
            color: var(--composer-placeholder, var(--text-dimmed));
            pointer-events: none;
            position: absolute;
          }
          .rich-input-area[data-dictation-caret="hidden"] {
            caret-color: transparent;
          }
          .dc-dictation-word {
            animation: dc-dictation-word 500ms ease-in-out both;
          }
          @keyframes dc-dictation-word {
            0% { color: var(--accent-text); opacity: 0.2; }
            18% { color: var(--accent-text); }
            48% { opacity: 1; }
            100% { color: inherit; opacity: 1; }
          }
          html[data-reduce-motion="on"] .dc-dictation-word {
            animation: none;
          }
          @media (prefers-reduced-motion: reduce) {
            html:not([data-reduce-motion="off"]) .dc-dictation-word {
              animation: none;
            }
          }
          .rich-input-area[data-chrome="default"]:focus {
            border-color: var(--border-active);
          }
          .dc-ref-icon {
            position: absolute;
            inset: 0;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            transition: opacity 110ms ease;
          }
          .dc-ref-icon > svg {
            display: block;
          }
          .dc-ref-icon-default {
            opacity: 1;
          }
          .dc-ref-icon-remove {
            opacity: 0;
            pointer-events: none;
          }
          .dc-file-ref:hover .dc-ref-icon-default,
          .dc-skill-ref:hover .dc-ref-icon-default,
          .dc-thread-ref:hover .dc-ref-icon-default {
            opacity: 0;
          }
          .dc-file-ref:hover .dc-ref-icon-remove,
          .dc-skill-ref:hover .dc-ref-icon-remove,
          .dc-thread-ref:hover .dc-ref-icon-remove {
            opacity: 1;
            pointer-events: auto;
            cursor: var(--cursor-interaction);
          }
        `}</style>
        <div
          ref={editorRef}
          role="textbox"
          aria-multiline="true"
          aria-placeholder={placeholder}
          aria-description={suggestion ? `${suggestion}. ${suggestionHint ?? ''}`.trim() : undefined}
          spellCheck={false}
          autoCorrect="off"
          autoCapitalize="off"
          contentEditable={!disabled}
          suppressContentEditableWarning
          data-placeholder={suggestion ?? placeholder}
          data-empty={showPh ? 'true' : 'false'}
          data-chrome={chrome}
          onInput={onInput}
          onClick={onEditorClick}
          onKeyDown={onKeyDown}
          onKeyUp={captureSelectionAndSyncCommandQuery}
          onCompositionStart={onCompositionStart}
          onCompositionEnd={onCompositionEnd}
          onMouseUp={captureSelectionAndSyncCommandQuery}
          onCopy={(e) => onCopyOrCut(e, false)}
          onCut={(e) => onCopyOrCut(e, true)}
          onPaste={onPaste}
          onFocus={() => {
            captureSelectionRange()
            onFocusChange?.(true)
          }}
          onBlur={() => {
            captureSelectionRange()
            onFocusChange?.(false)
          }}
          className="rich-input-area"
          style={{
            position: 'relative',
            flex: 1,
            resize: 'none',
            border: chrome === 'default' ? '1px solid var(--border-default)' : 'none',
            borderRadius: chrome === 'default' ? '8px' : '0',
            padding: chrome === 'inline' ? '4px 2px' : chrome === 'minimal' ? '8px 2px 6px' : '8px 12px',
            fontSize: 'var(--conversation-font-size)',
            fontWeight: 'var(--conversation-font-weight)',
            lineHeight: 'var(--conversation-line-height)',
            fontFamily: 'var(--font-sans)',
            whiteSpace: 'break-spaces',
            overflowWrap: 'break-word',
            backgroundColor:
              chrome !== 'default'
                ? 'transparent'
                : disabled
                  ? 'var(--bg-tertiary)'
                  : 'var(--bg-secondary)',
            color: disabled ? 'var(--text-dimmed)' : 'var(--text-primary)',
            outline: 'none',
            overflowY: 'auto',
            minHeight: chrome === 'inline' ? '22px' : '40px',
            cursor: disabled ? 'not-allowed' : 'text',
            opacity: disabled ? 0.6 : 1
          }}
        />
      </div>
    )
  }
)

import type { ComposerVoiceLive } from '../../voice/composerDraftBridge'
import { REF_SELECTOR, isRefElement } from './richInputConstants'

export interface DictationStart {
  visible: boolean
  reveal: () => void
}

export interface RichInputDictationHandle {
  beginDictation: (start: DictationStart) => void
  setDictationVisible: (visible: boolean) => void
  hasDraftContent: () => boolean
  updateDictation: (text: string) => void
  finishDictation: (text: string) => boolean
  cancelDictation: () => void
  releaseDictation: () => void
}

export function richInputVoiceLive(ref: { readonly current: RichInputDictationHandle | null }): ComposerVoiceLive {
  return {
    begin: (start) => ref.current?.beginDictation(start),
    setVisible: (visible) => ref.current?.setDictationVisible(visible),
    hasContent: () => ref.current?.hasDraftContent() ?? false,
    update: (text) => ref.current?.updateDictation(text),
    finish: (text) => ref.current?.finishDictation(text) ?? false,
    cancel: () => ref.current?.cancelDictation(),
    release: () => ref.current?.releaseDictation()
  }
}

interface Arrival {
  from: number
  to: number
  startedAt: number
  delay: number
}

interface DictationHost {
  editor: () => HTMLDivElement | null
  isComposing: () => boolean
  changed: () => void
}

const LIVE_CLASS = 'dc-dictation-live'
const WORD_CLASS = 'dc-dictation-word'
const ARRIVAL_MS = 500
const WORD_STAGGER_MS = 30
const MAX_WORD_DELAY_MS = 120
const PUNCTUATION = /^[.!?,;:…。！？、，；：।॥]+(?=\s|$)/u
const TRAILING_PUNCTUATION = /[.!?,;:…。！？、，；：।॥]+\s*$/u
const WORD_CHAR = /[\p{L}\p{N}\p{M}]/u
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u
const wordSegmenter = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter(undefined, { granularity: 'word' }) : null

/** The part of `text` the user has not frozen yet. `consumed` is the transcript shown when they froze it. */
export function dictationRemainder(consumed: string, text: string): string {
  if (!consumed) return text
  if (text.startsWith(consumed)) return text.slice(consumed.length)
  const stem = consumed.replace(TRAILING_PUNCTUATION, '')
  if (stem && text.startsWith(stem)) return text.slice(wordEnd(text, stem.length))
  return text.slice(wordEnd(text, Math.min(consumed.length, text.length)))
}

export function dictationSpacing(before: string, live: string, after: string): { leading: string; trailing: string } {
  if (!live) return { leading: '', trailing: '' }
  const first = live[0]!
  const last = live.at(-1)!
  const leading = before && !/[\s([{“‘]$/u.test(before) && WORD_CHAR.test(first) &&
    !(CJK.test(first) && CJK.test(before.at(-1)!)) ? ' ' : ''
  const trailing = after && WORD_CHAR.test(last) && WORD_CHAR.test(after[0]!) &&
    !(CJK.test(last) && CJK.test(after[0]!)) ? ' ' : ''
  return { leading, trailing }
}

export function wordArrivals(text: string, from: number, startedAt: number): Arrival[] {
  const words = splitWords(text.slice(from))
  return words.map((word, index) => ({
    from: from + word.from,
    to: from + word.to,
    startedAt,
    delay: Math.min(index * WORD_STAGGER_MS, MAX_WORD_DELAY_MS)
  }))
}

function splitWords(text: string): Array<{ from: number; to: number }> {
  if (wordSegmenter) {
    return [...wordSegmenter.segment(text)]
      .filter((part) => /\S/u.test(part.segment))
      .map((part) => ({ from: part.index, to: part.index + part.segment.length }))
  }
  return [...text.matchAll(/\S+/gu)].map((match) => ({ from: match.index, to: match.index + match[0].length }))
}

function wordEnd(text: string, offset: number): number {
  if (offset <= 0 || offset >= text.length) return offset
  if (!WORD_CHAR.test(text[offset - 1]!) || !WORD_CHAR.test(text[offset]!)) return offset
  let end = offset
  while (end < text.length && WORD_CHAR.test(text[end]!)) end += 1
  return end
}

function commonPrefix(a: string, b: string): number {
  let index = 0
  while (index < a.length && index < b.length && a[index] === b[index]) index += 1
  return index
}

/**
 * Writes a streaming transcript into a contentEditable editor. The live text sits in one
 * span the serializer reads as plain text, so drafts, Send and linear offsets see it as
 * ordinary text while each update can rewrite just that range.
 */
export class RichInputDictation implements RichInputDictationHandle {
  private live: HTMLSpanElement | null = null
  private active = false
  private consumed = ''
  private transcript = ''
  private shown = ''
  private arrivals: Arrival[] = []
  private followCaret = false
  private expectedCaret: number | null = null
  private pending: string | null = null
  private concealed = false
  private reveal: (() => void) | null = null

  constructor(private readonly host: DictationHost) {}

  beginDictation(start: DictationStart): void {
    const editor = this.host.editor()
    if (!editor) return
    this.reset()
    this.active = true
    this.concealed = !start.visible
    this.reveal = start.reveal
    const range = this.insertionRange(editor)
    if (!this.hasDraftContent()) editor.dataset.dictationCaret = 'hidden'
    this.live = this.createLive(editor, range)
    // The microphone took focus. A hidden transcript keeps the collapsed editor focused
    // so Enter, Escape and typing still work.
    editor.focus({ preventScroll: true })
    this.followCaret = true
    this.placeCaret(this.live, 0)
    document.addEventListener('selectionchange', this.onSelectionChange)
    editor.addEventListener('beforeinput', this.onEdit, true)
    editor.addEventListener('paste', this.onEdit, true)
    editor.addEventListener('compositionstart', this.onEdit, true)
  }

  setDictationVisible(visible: boolean): void {
    if (!this.active || this.concealed === !visible) return
    this.concealed = !visible
    const editor = this.host.editor()
    editor?.focus({ preventScroll: true })
    if (!visible || !this.live?.isConnected) return
    this.followCaret = true
    this.placeCaret(this.live, this.shown.trimEnd().length)
  }

  hasDraftContent(): boolean {
    const editor = this.host.editor()
    return Boolean(editor && (editor.textContent?.trim() || editor.querySelector(REF_SELECTOR)))
  }

  updateDictation(text: string): void {
    if (!this.active) return
    if (this.host.isComposing()) {
      this.pending = text
      return
    }
    this.pending = null
    this.write(text, true)
  }

  finishDictation(text: string): boolean {
    if (!this.active) return false
    this.pending = null
    this.write(text.trim(), false)
    const live = this.live?.isConnected ? this.live : null
    const shown = this.shown
    const following = this.followCaret
    this.stop()
    if (live) this.commit(live, shown, following)
    this.host.changed()
    return true
  }

  cancelDictation(): void {
    if (!this.active) return
    const live = this.live
    this.stop()
    live?.remove()
    this.host.changed()
  }

  releaseDictation(): void {
    if (!this.active) return
    const live = this.live
    this.stop()
    if (live) this.unwrap(live)
  }

  freeze(): void {
    if (!this.active || !this.live) return
    this.consumed = this.transcript
    const live = this.live
    this.live = null
    this.shown = ''
    this.arrivals = []
    this.followCaret = true
    delete this.host.editor()?.dataset.dictationCaret
    this.unwrap(live)
  }

  compositionEnded(): void {
    if (this.pending === null) return
    const text = this.pending
    queueMicrotask(() => this.updateDictation(text))
  }

  dispose(): void {
    this.releaseDictation()
  }

  /** Re-inserts the settled text as one editing command, so Undo removes the dictation. */
  private commit(live: HTMLSpanElement, text: string, following: boolean): void {
    const editor = this.host.editor()
    const selection = window.getSelection()
    if (!editor || !selection || !text) {
      live.remove()
      return
    }
    const saved = !following && selection.rangeCount > 0 && editor.contains(selection.anchorNode)
      ? textOffset(editor, selection.anchorNode!, selection.anchorOffset)
      : null
    const at = document.createRange()
    at.setStartBefore(live)
    at.collapse(true)
    live.remove()
    editor.focus({ preventScroll: true })
    selection.removeAllRanges()
    selection.addRange(at)
    document.execCommand('insertText', false, text)
    if (saved !== null) {
      const point = locateText(editor, saved)
      selection.collapse(point.node, point.offset)
    }
  }

  private write(text: string, animate: boolean): void {
    const editor = this.host.editor()
    if (!editor) return
    this.transcript = text
    let live = this.live?.isConnected ? this.live : null
    let remainder = dictationRemainder(this.consumed, text)
    if (!live) {
      remainder = remainder.replace(PUNCTUATION, '').trim()
      if (!remainder) return
      live = this.createLive(editor, this.insertionRange(editor))
      this.live = live
    }
    remainder = remainder.trim()
    const { leading, trailing } = dictationSpacing(textBefore(editor, live), remainder, textAfter(editor, live))
    const next = remainder ? `${leading}${remainder}${trailing}` : ''
    const now = performance.now()
    const extends_ = next.startsWith(this.shown.trimEnd())
    const kept = commonPrefix(this.shown, next)
    this.arrivals = animate && extends_
      ? [
        ...this.arrivals.filter((item) => item.to <= kept && now - item.startedAt < ARRIVAL_MS + item.delay),
        ...wordArrivals(next, kept, now)
      ]
      : []
    this.shown = next
    const pinned = editor.scrollHeight - editor.clientHeight - editor.scrollTop <= 1
    renderLive(live, next, this.arrivals, now)
    if (this.followCaret) this.placeCaret(live, next.length - trailing.length)
    this.host.changed()
    if (pinned) editor.scrollTop = editor.scrollHeight
  }

  private insertionRange(editor: HTMLDivElement): Range | null {
    const selection = window.getSelection()
    if (!selection || selection.rangeCount === 0) return null
    const range = selection.getRangeAt(0)
    if (!editor.contains(range.endContainer)) return null
    const point = range.cloneRange()
    point.collapse(false)
    return point
  }

  private createLive(editor: HTMLDivElement, range: Range | null): HTMLSpanElement {
    const live = document.createElement('span')
    live.className = LIVE_CLASS
    if (range) {
      const container = range.startContainer
      const host = container.nodeType === Node.TEXT_NODE ? container.parentElement : container as Element
      const ref = host?.closest(REF_SELECTOR)
      if (ref && editor.contains(ref)) {
        ref.after(live)
        return live
      }
      range.insertNode(live)
      return live
    }
    const placeholder = editor.lastChild?.nodeName === 'BR' ? editor.lastChild : null
    if (placeholder) editor.insertBefore(live, placeholder)
    else editor.appendChild(live)
    return live
  }

  private placeCaret(live: HTMLSpanElement, offset: number): void {
    const selection = window.getSelection()
    if (!selection) return
    const point = locateInLive(live, offset)
    selection.collapse(point.node, point.offset)
    const editor = this.host.editor()
    this.expectedCaret = editor ? textOffset(editor, point.node, point.offset) : null
  }

  private onEdit = (): void => {
    if (!this.active || !this.concealed) return
    this.concealed = false
    this.reveal?.()
  }

  private onSelectionChange = (): void => {
    const editor = this.host.editor()
    const selection = window.getSelection()
    if (!editor || !selection || selection.rangeCount === 0) return
    if (!editor.contains(selection.anchorNode) || !this.live) return
    if (this.followCaret && selection.isCollapsed &&
      textOffset(editor, selection.anchorNode!, selection.anchorOffset) === this.expectedCaret) return
    this.followCaret = false
    delete editor.dataset.dictationCaret
  }

  private unwrap(live: HTMLSpanElement): void {
    if (this.live === live || !live.isConnected) return
    const editor = this.host.editor()
    const selection = window.getSelection()
    const caret = selection && selection.rangeCount > 0 && live.contains(selection.anchorNode)
      ? textOffset(live, selection.anchorNode!, selection.anchorOffset)
      : null
    const text = document.createTextNode(live.textContent ?? '')
    live.replaceWith(text)
    if (caret !== null && selection && editor?.contains(text)) selection.collapse(text, caret)
  }

  private stop(): void {
    this.active = false
    this.live = null
    this.consumed = ''
    this.transcript = ''
    this.shown = ''
    this.arrivals = []
    this.pending = null
    this.followCaret = false
    this.expectedCaret = null
    this.concealed = false
    this.reveal = null
    document.removeEventListener('selectionchange', this.onSelectionChange)
    const editor = this.host.editor()
    editor?.removeEventListener('beforeinput', this.onEdit, true)
    editor?.removeEventListener('paste', this.onEdit, true)
    editor?.removeEventListener('compositionstart', this.onEdit, true)
    delete editor?.dataset.dictationCaret
  }

  private reset(): void {
    if (this.active) this.cancelDictation()
  }
}

function renderLive(live: HTMLSpanElement, text: string, arrivals: Arrival[], now: number): void {
  const nodes: Node[] = []
  let cursor = 0
  for (const arrival of arrivals) {
    if (arrival.from > cursor) nodes.push(document.createTextNode(text.slice(cursor, arrival.from)))
    const word = document.createElement('span')
    word.className = WORD_CLASS
    word.style.animationDelay = `${Math.round(arrival.delay - (now - arrival.startedAt))}ms`
    word.textContent = text.slice(arrival.from, arrival.to)
    nodes.push(word)
    cursor = arrival.to
  }
  if (cursor < text.length) nodes.push(document.createTextNode(text.slice(cursor)))
  live.replaceChildren(...nodes)
}

function locateInLive(live: HTMLSpanElement, offset: number): { node: Node; offset: number } {
  let remaining = offset
  const walker = document.createTreeWalker(live, NodeFilter.SHOW_TEXT)
  let last: Text | null = null
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    last = node
    if (remaining <= node.length) return { node, offset: remaining }
    remaining -= node.length
  }
  return last ? { node: last, offset: last.length } : { node: live, offset: 0 }
}

function locateText(root: HTMLElement, offset: number): { node: Node; offset: number } {
  let remaining = offset
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    if (remaining <= node.length) return { node, offset: remaining }
    remaining -= node.length
  }
  return { node: root, offset: root.childNodes.length }
}

function textOffset(root: HTMLElement, node: Node, offset: number): number {
  const range = document.createRange()
  range.selectNodeContents(root)
  range.setEnd(node, offset)
  return range.toString().length
}

function textBefore(editor: HTMLElement, live: HTMLElement): string {
  const range = document.createRange()
  range.selectNodeContents(editor)
  range.setEndBefore(live)
  return neighbourText(range.cloneContents(), 'end')
}

function textAfter(editor: HTMLElement, live: HTMLElement): string {
  const range = document.createRange()
  range.selectNodeContents(editor)
  range.setStartAfter(live)
  return neighbourText(range.cloneContents(), 'start')
}

function neighbourText(fragment: DocumentFragment, side: 'start' | 'end'): string {
  let out = ''
  const walk = (node: Node): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      out += node.textContent ?? ''
      return
    }
    if (!(node instanceof HTMLElement)) return
    if (isRefElement(node)) {
      out += 'x'
      return
    }
    if (node.tagName === 'BR') {
      out += '\n'
      return
    }
    node.childNodes.forEach(walk)
  }
  fragment.childNodes.forEach(walk)
  return side === 'end' ? out.slice(-2) : out.slice(0, 2)
}

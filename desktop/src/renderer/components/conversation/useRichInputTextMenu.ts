import { useCallback, type MouseEvent, type RefObject } from 'react'
import { useOptionalT } from '../../contexts/LocaleContext'
import { addToast } from '../../stores/toastStore'
import type { ComposerDraftSegment } from '../../types/composerDraft'
import { collectComposerDraftSegments, stringifyComposerDraftSegments } from './richInputSerialization'

interface RichInputSelection {
  range: Range
  segments: ComposerDraftSegment[]
  text: string
}

export function readRichInputSelection(editor: HTMLElement | null): RichInputSelection | null {
  const selection = window.getSelection()
  if (!editor || !selection || selection.rangeCount === 0 || selection.isCollapsed) return null
  const range = selection.getRangeAt(0)
  if (!editor.contains(range.commonAncestorContainer)) return null
  const container = document.createElement('div')
  container.appendChild(range.cloneContents())
  const segments = collectComposerDraftSegments(container)
  return { range, segments, text: stringifyComposerDraftSegments(segments) }
}

export function useRichInputTextMenu(
  editorRef: RefObject<HTMLElement | null>,
  disabled: boolean | undefined
): (event: MouseEvent<HTMLElement>) => void {
  const t = useOptionalT()
  return useCallback((event) => {
    const editor = editorRef.current
    if (!editor || disabled) return
    event.preventDefault()
    event.stopPropagation()
    editor.focus()
    void window.api.shell.showTextMenu({
      x: event.clientX,
      y: event.clientY,
      selectionText: readRichInputSelection(editor)?.text ?? '',
      editable: true
    }).catch(() => addToast(t('conversation.selection.menuFailed'), 'error'))
  }, [disabled, editorRef, t])
}

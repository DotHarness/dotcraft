import { useCallback, useEffect, useRef, type RefObject } from 'react'
import { parseComposerTrigger } from './richInputQueries'

type QueryHandler = (query: string | null) => void

export function useRichInputTriggers(
  editor: RefObject<HTMLDivElement | null>,
  commandRange: RefObject<{ start: number; end: number } | null>,
  beforeCaret: (editor: HTMLElement) => string,
  onAtQuery?: QueryHandler,
  onSlashQuery?: QueryHandler,
  onSkillQuery?: QueryHandler
) {
  const caret = useRef<{ node: Node; offset: number } | null>(null)

  const clear = useCallback(() => {
    caret.current = null
    onSlashQuery?.(null)
    onSkillQuery?.(null)
  }, [onSlashQuery, onSkillQuery])

  const sync = useCallback((input: boolean) => {
    const el = editor.current
    if (!el || commandRange.current) return
    const selection = el.ownerDocument.getSelection()
    const node = selection?.anchorNode
    if (!selection?.isCollapsed || !node || !el.contains(node)) {
      clear()
      if (input) onAtQuery?.(null)
      return
    }
    const offset = selection.anchorOffset
    if (!input && caret.current?.node === node && caret.current.offset === offset) return
    caret.current = { node, offset }
    const match = parseComposerTrigger(beforeCaret(el))
    if (input || match?.trigger === '/' || match?.trigger === '$') {
      onAtQuery?.(match?.trigger === '@' ? match.query : null)
    }
    onSlashQuery?.(match?.trigger === '/' ? match.query : null)
    onSkillQuery?.(match?.trigger === '$' ? match.query : null)
  }, [beforeCaret, clear, commandRange, editor, onAtQuery, onSlashQuery, onSkillQuery])

  const syncSelection = useCallback(() => {
    const el = editor.current
    if (el && el.ownerDocument.activeElement === el) sync(false)
  }, [editor, sync])

  useEffect(() => {
    const doc = editor.current?.ownerDocument
    if (!doc || (!onSlashQuery && !onSkillQuery)) return
    doc.addEventListener('selectionchange', syncSelection)
    return () => doc.removeEventListener('selectionchange', syncSelection)
  }, [editor, onSlashQuery, onSkillQuery, syncSelection])

  const syncInput = useCallback(() => sync(true), [sync])
  return { syncInput, syncSelection, clear }
}

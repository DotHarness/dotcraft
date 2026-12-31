import { useEffect, useState, type RefObject } from 'react'
import { lineBoxes, spotBetween, type Passage } from '../spots/spotTarget'

function textLayerOf(node: Node | null): HTMLElement | null {
  const element = node instanceof Element ? node : node?.parentElement
  return element?.closest<HTMLElement>('[data-pdf-text]') ?? null
}

function selectedPassage(root: HTMLElement): Passage | null {
  const selection = document.getSelection()
  if (!selection || selection.isCollapsed) return null
  const layer = textLayerOf(selection.anchorNode)
  if (!layer || !root.contains(layer) || layer !== textLayerOf(selection.focusNode)) return null
  const text = selection.toString().replace(/\s+/g, ' ').trim()
  const sheet = layer.closest('[data-sheet]')!.getBoundingClientRect()
  const at = (left: number, top: number): { x: number; y: number } => ({
    x: (left - sheet.left) / sheet.width * 100,
    y: (top - sheet.top) / sheet.height * 100
  })
  const lines = lineBoxes(selection.getRangeAt(0).getClientRects())
    .map(({ left, top, right, bottom }) => spotBetween(at(left, top), at(right, bottom)))
  return text && lines.length > 0 ? { page: Number(layer.dataset.pdfText), text, lines } : null
}

export function usePdfSelection(root: RefObject<HTMLElement | null>, enabled: boolean): Passage | null {
  const [passage, setPassage] = useState<Passage | null>(null)
  useEffect(() => {
    if (!enabled) return
    let pressed: HTMLElement | null = null
    const read = (): void => setPassage(selectedPassage(root.current!))
    const press = ({ target }: PointerEvent): void => {
      pressed = target instanceof Node && root.current!.contains(target) ? textLayerOf(target) : null
      pressed?.toggleAttribute('data-selecting', true)
    }
    const release = (): void => {
      if (!pressed) return
      pressed.removeAttribute('data-selecting')
      pressed = null
      read()
    }
    const change = (): void => {
      if (pressed) setPassage(null)
      else read()
    }
    document.addEventListener('pointerdown', press)
    document.addEventListener('pointerup', release)
    document.addEventListener('pointercancel', release)
    document.addEventListener('selectionchange', change)
    return () => {
      document.removeEventListener('pointerdown', press)
      document.removeEventListener('pointerup', release)
      document.removeEventListener('pointercancel', release)
      document.removeEventListener('selectionchange', change)
      setPassage(null)
    }
  }, [enabled, root])
  return passage
}

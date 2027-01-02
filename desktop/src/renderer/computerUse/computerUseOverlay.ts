import type { ComputerUseOverlayState } from '../../shared/computerUseOverlay'
import { accentTextFor } from '../../shared/themeDerive'
import { DEFAULT_SEEDS } from '../../shared/themeSeed'
import { createBrowserCursorOverlay } from '../browser/browserCursorOverlay'
import '../browser/browser-guest.css'
import { prefersReducedMotion } from '../utils/appearance'
import './computer-use-overlay.css'

export interface ComputerUseOverlay {
  update(state: ComputerUseOverlayState): void
  destroy(): void
}

const MARK = '<svg class="dc-computer-use-mark" viewBox="0 0 28 28" aria-hidden="true"><path d="M4.7 3.9 21.8 14l-8.2 1.7L9.5 23.3 4.7 3.9Z"/></svg>'

function element(className: string): HTMLElement {
  const node = document.createElement('span')
  node.className = className
  return node
}

export function createComputerUseOverlay(
  parent: HTMLElement,
  onCursorArrived: (moveSequence: number) => void
): ComputerUseOverlay {
  const root = document.createElement('div')
  const glow = element('dc-computer-use-glow')
  const pill = element('dc-computer-use-pill')
  const using = element('dc-computer-use-using')
  const hint = element('dc-computer-use-hint')
  root.className = 'dc-computer-use-overlay'
  pill.setAttribute('role', 'status')
  pill.innerHTML = MARK
  pill.append(using, hint)
  root.append(glow, pill)
  parent.append(root)

  const cursor = createBrowserCursorOverlay(root, onCursorArrived)
  let cursorShown = false

  function updateCursor(state: ComputerUseOverlayState): void {
    const size = { width: root.clientWidth, height: root.clientHeight }
    const next = state.shown ? state.cursor : undefined
    if (!next) {
      cursorShown = false
      cursor.update({ shown: false, size })
      return
    }
    if (!cursorShown) cursor.update({ shown: true, size, cursor: { visible: true, ...next.from } })
    cursorShown = true
    const { x, y, moveSequence, label, pressed } = next
    cursor.update({ shown: true, size, pressed, cursor: { visible: true, x, y, moveSequence, label } })
  }

  return {
    update(state) {
      const { surface, ink } = DEFAULT_SEEDS.dark
      root.style.setProperty('--computer-use-accent', state.accent)
      root.style.setProperty('--computer-use-tone', accentTextFor(state.accent, surface, ink))
      root.style.setProperty('--computer-use-top', `${state.topInset}px`)
      root.dataset.shown = String(state.shown)
      root.dataset.still = String(prefersReducedMotion())
      using.textContent = state.strings.usingComputer
      hint.textContent = state.strings.escToCancel
      updateCursor(state)
    },
    destroy() {
      cursor.destroy()
      root.remove()
    }
  }
}

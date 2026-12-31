export const WINDOW_UNFOCUSED_ATTR = 'data-window-unfocused'

const listeners = new Set<(focused: boolean) => void>()

function isDetachedPetWindow(): boolean {
  return document.documentElement.hasAttribute('data-desktop-pet-window')
}

export function isWindowFocused(): boolean {
  if (isDetachedPetWindow()) return true
  if (document.hidden) return false
  return typeof document.hasFocus === 'function' ? document.hasFocus() : true
}

function syncFocusState(focused: boolean): void {
  const effective = isDetachedPetWindow() ? true : focused
  const wasUnfocused = document.documentElement.hasAttribute(WINDOW_UNFOCUSED_ATTR)
  const nextUnfocused = !effective
  if (wasUnfocused !== nextUnfocused) {
    document.documentElement.toggleAttribute(WINDOW_UNFOCUSED_ATTR, nextUnfocused)
    for (const listener of listeners) listener(effective)
  }
}

export function subscribeWindowFocus(listener: (focused: boolean) => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function observeWindowFocus(): () => void {
  if (isDetachedPetWindow()) {
    document.documentElement.removeAttribute(WINDOW_UNFOCUSED_ATTR)
    return () => {}
  }

  const onFocus = () => syncFocusState(!document.hidden)
  const onBlur = () => syncFocusState(false)
  const onVisibility = () => syncFocusState(isWindowFocused())

  syncFocusState(isWindowFocused())
  window.addEventListener('focus', onFocus)
  window.addEventListener('blur', onBlur)
  window.addEventListener('pointerdown', onFocus, true)
  window.addEventListener('keydown', onFocus, true)
  document.addEventListener('visibilitychange', onVisibility)

  return () => {
    window.removeEventListener('focus', onFocus)
    window.removeEventListener('blur', onBlur)
    window.removeEventListener('pointerdown', onFocus, true)
    window.removeEventListener('keydown', onFocus, true)
    document.removeEventListener('visibilitychange', onVisibility)
    document.documentElement.removeAttribute(WINDOW_UNFOCUSED_ATTR)
  }
}

import type { WindowVisibilityState } from '../../preload/api.d'

export const WINDOW_HIDDEN_ATTR = 'data-window-hidden'
export const WINDOW_UNFOCUSED_ATTR = 'data-window-unfocused'

const listeners = new Set<(focused: boolean) => void>()
let nativeWindowState: WindowVisibilityState | null = null

function isDetachedPetWindow(): boolean {
  return document.documentElement.hasAttribute('data-desktop-pet-window')
}

function isWindowHidden(): boolean {
  return document.hidden || nativeWindowState?.visible === false || nativeWindowState?.minimized === true
}

export function isWindowFocused(): boolean {
  if (isDetachedPetWindow()) return true
  if (isWindowHidden()) return false
  return nativeWindowState?.focused ?? document.hasFocus()
}

function syncWindowState(focused: boolean): void {
  const root = document.documentElement
  root.toggleAttribute(WINDOW_HIDDEN_ATTR, isWindowHidden())
  const wasFocused = !root.hasAttribute(WINDOW_UNFOCUSED_ATTR)
  if (wasFocused === focused) return
  root.toggleAttribute(WINDOW_UNFOCUSED_ATTR, !focused)
  for (const listener of listeners) listener(focused)
}

export function subscribeWindowFocus(listener: (focused: boolean) => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function clearWindowAttributes(): void {
  document.documentElement.removeAttribute(WINDOW_HIDDEN_ATTR)
  document.documentElement.removeAttribute(WINDOW_UNFOCUSED_ATTR)
}

export function observeWindowFocus(): () => void {
  if (isDetachedPetWindow()) {
    clearWindowAttributes()
    return () => {}
  }

  const onVisibility = () => syncWindowState(isWindowFocused())
  const windowApi = window.api?.window
  if (windowApi?.onVisibilityChanged) {
    let active = true
    let receivedEvent = false
    const applyState = (state: WindowVisibilityState) => {
      nativeWindowState = state
      onVisibility()
    }
    const unsubscribe = windowApi.onVisibilityChanged((state) => {
      receivedEvent = true
      applyState(state)
    })
    void windowApi.getVisibilityState?.()
      .then((state) => {
        if (active && !receivedEvent && state) applyState(state)
      })
      .catch(() => {})
    document.addEventListener('visibilitychange', onVisibility)

    return () => {
      active = false
      nativeWindowState = null
      unsubscribe()
      document.removeEventListener('visibilitychange', onVisibility)
      clearWindowAttributes()
    }
  }

  const onFocus = () => syncWindowState(!document.hidden)
  const onBlur = () => syncWindowState(false)

  onVisibility()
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
    clearWindowAttributes()
  }
}

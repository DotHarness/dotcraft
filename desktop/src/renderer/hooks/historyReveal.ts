import { beginTurnReveal } from '../components/conversation/turnNavigation/turnReveal'
import { useThreadStore } from '../stores/threadStore'
import { addToast } from '../stores/toastStore'

export function runHistoryReveal(
  scrollEl: HTMLElement,
  threadId: string,
  finish: () => void,
  reveal: (signal: AbortSignal) => Promise<void>
): () => void {
  const controller = beginTurnReveal(scrollEl)
  const { signal } = controller
  // A remount can dispose this effect before the first frame without consuming the request.
  const frame = requestAnimationFrame(() => {
    if (signal.aborted) return finish()
    signal.addEventListener('abort', finish, { once: true })
    void reveal(signal).catch((error) => {
      if (!signal.aborted) addToast(String(error), 'error')
    }).finally(() => {
      if (!signal.aborted) finish()
    })
  })
  return () => {
    cancelAnimationFrame(frame)
    signal.removeEventListener('abort', finish)
    controller.abort()
    if (useThreadStore.getState().activeThreadId !== threadId) finish()
  }
}

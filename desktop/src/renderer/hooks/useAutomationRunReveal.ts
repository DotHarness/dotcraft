import { useEffect, type RefObject } from 'react'
import { useAutomationRunNavigation } from '../stores/automationRunNavigation'
import { useThreadStore } from '../stores/threadStore'
import { useConversationStore } from '../stores/conversationStore'
import { loadThreadHistoryGap, useThreadHistoryStore } from '../stores/threadHistoryStore'
import { addToast } from '../stores/toastStore'
import { useT } from '../contexts/LocaleContext'
import { useAutomationsStore } from '../stores/automationsStore'
import { waitForRevealTarget, type ScrollToLoadedTurn } from '../components/conversation/turnNavigation/turnReveal'
import { runHistoryReveal } from './historyReveal'

export function useAutomationRunReveal(
  container: RefObject<HTMLDivElement | null>,
  scrollToTurn?: ScrollToLoadedTurn
): void {
  const target = useAutomationRunNavigation(s => s.target)
  const active = useThreadStore(s => s.activeThreadId)
  const historyReady = useThreadHistoryStore(s => s.threadId === active && s.headLoaded)
  const t = useT()

  useEffect(() => {
    const scrollEl = container.current
    if (!target?.turnId || !active || active !== target.threadId || !historyReady || !scrollEl) return
    const { turnId } = target
    const finish = (): void => {
      if (useAutomationRunNavigation.getState().target === target) useAutomationRunNavigation.setState({ target: null })
    }
    const unavailable = (): void => { addToast(t('automation.runUnavailable'), 'error') }

    return runHistoryReveal(scrollEl, active, finish, async (signal) => {
      const current = () => !signal.aborted && scrollEl.isConnected &&
        useThreadStore.getState().activeThreadId === active && useAutomationRunNavigation.getState().target === target
      while (current() && !useConversationStore.getState().turns.some(turn => turn.id === turnId)) {
        const gap = useThreadHistoryStore.getState().gaps.at(-1)
        if (!gap) return unavailable()
        await loadThreadHistoryGap(gap.id, 'older')
      }
      if (!current()) return
      if (scrollToTurn) {
        await new Promise<number>(requestAnimationFrame)
        if (!current()) return
        const row = await scrollToTurn(turnId, { signal })
        if (!current()) return
        if (!row || !scrollEl.contains(row)) return unavailable()
      } else {
        const node = await waitForRevealTarget(scrollEl, signal, () =>
          [...scrollEl.querySelectorAll<HTMLElement>('[data-turn-id]')].find(el => el.dataset.turnId === turnId))
        if (!current()) return
        if (!node) return unavailable()
        node.scrollIntoView({ block: 'start' })
      }
      void useAutomationsStore.getState().markRunsRead(target.automationId, [target.id], true)
        .catch(error => addToast(String(error), 'error'))
    })
  }, [target, active, historyReady, container, scrollToTurn, t])
}

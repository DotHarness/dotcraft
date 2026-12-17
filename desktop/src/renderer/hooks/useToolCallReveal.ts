import { useEffect, type RefObject } from 'react'
import { useConversationStore } from '../stores/conversationStore'
import { waitForRevealTarget, type ScrollToLoadedTurn } from '../components/conversation/turnNavigation/turnReveal'
import { runHistoryReveal } from './historyReveal'
import { loadThreadHistoryGap, useThreadHistoryStore } from '../stores/threadHistoryStore'
import { loadTurnItems, useTurnItemsLoadStore } from '../stores/turnItemsLoadStore'
import { useThreadStore } from '../stores/threadStore'
import { addToast } from '../stores/toastStore'
import { findToolCallRevealTarget, finishToolCallReveal, useToolCallRevealStore, type ToolCallRevealMatch } from '../stores/toolCallRevealStore'
import { useT } from '../contexts/LocaleContext'
import { prefersReducedMotion } from '../utils/appearance'

const EXPAND_SETTLE_MS = 260
const FLASH_KEYFRAMES: Keyframe[] = [
  { backgroundColor: 'color-mix(in srgb, var(--text-primary) 10%, transparent)' },
  { backgroundColor: 'color-mix(in srgb, var(--text-primary) 10%, transparent)', offset: 0.35 },
  { backgroundColor: 'transparent' }
]
const FLASH_TIMING: KeyframeAnimationOptions = { duration: 1400, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' }

function unavailableMessageKey(match: ToolCallRevealMatch): string {
  if ('agentPath' in match) return 'conversation.revealSubagentUnavailable'
  if ('workflowRunId' in match) return 'conversation.revealWorkflowUnavailable'
  return 'conversation.revealCommandUnavailable'
}

export function useToolCallReveal(
  container: RefObject<HTMLDivElement | null>,
  scrollToTurn?: ScrollToLoadedTurn
): void {
  const request = useToolCallRevealStore((s) => s.request)
  const active = useThreadStore((s) => s.activeThreadId)
  const historyReady = useThreadHistoryStore((s) => s.threadId === active && s.headLoaded)
  const t = useT()

  useEffect(() => {
    const scrollEl = container.current
    if (!request || !scrollEl || active !== request.threadId || !historyReady) return
    const finish = () => finishToolCallReveal(request.nonce)
    const unavailable = (): void => { addToast(t(unavailableMessageKey(request.match)), 'error') }

    return runHistoryReveal(scrollEl, active, finish, async (signal) => {
      const current = () => !signal.aborted && scrollEl.isConnected &&
        useThreadStore.getState().activeThreadId === active && useToolCallRevealStore.getState().request === request
      const findTarget = () => findToolCallRevealTarget(useConversationStore.getState().turns, request)
      let target = findTarget()
      while (current() && !target) {
        const summarized = useConversationStore.getState().turns.findLast((turn) => turn.summary)
        if (summarized) {
          await loadTurnItems(active, summarized.id, current)
          if (current() && useTurnItemsLoadStore.getState().statuses[summarized.id] === 'failed') return unavailable()
        } else {
          const gap = useThreadHistoryStore.getState().gaps.at(-1)
          if (!gap) return unavailable()
          await loadThreadHistoryGap(gap.id, 'older')
        }
        if (!current()) return
        target = findTarget()
      }
      if (!current() || !target) return
      useToolCallRevealStore.setState({ target })
      const { callId, turnId } = target
      const find = () => [...scrollEl.querySelectorAll<HTMLElement>('[data-call-id]')]
        .find((node) => node.dataset.callId === callId && !node.closest('[inert]'))
      await new Promise<number>(requestAnimationFrame)
      if (!current()) return
      if (!find() && scrollToTurn) {
        const row = await scrollToTurn(turnId, { align: 'center', signal, response: true })
        if (!current()) return
        if (!row) return unavailable()
      }
      const item = await waitForRevealTarget(scrollEl, signal, find)
      if (!current()) return
      if (!item) return unavailable()
      await new Promise((resolve) => window.setTimeout(resolve, EXPAND_SETTLE_MS))
      if (!current()) return
      const node = find()
      if (!node) return unavailable()
      const reduced = prefersReducedMotion()
      node.scrollIntoView({ block: 'center', behavior: reduced ? 'instant' : 'smooth' })
      if (!reduced) node.animate?.(FLASH_KEYFRAMES, FLASH_TIMING)
    })
  }, [request, active, historyReady, container, scrollToTurn, t])
}

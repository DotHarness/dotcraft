import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { activeFindMatch, useFindStore } from '../../../stores/findStore'
import { useToolCallRevealTarget } from '../../../stores/toolCallRevealStore'
import type { ConversationItem } from '../../../types/conversation'
import { isToolItemLive } from '../../../utils/toolCallAggregation'
import { splitAssistantMessage } from '../assistantMessageSegments'
import { useResponseSelectionStore } from '../responseSelectionStore'
import { resolveCoreFallbackPlan } from '../turnActivityTimeline'
import { zoomOf } from './turnViewport'
import styles from './ActivityWindows.module.css'

const MIN_ROWS = 48
const BATCH_SIZE = 12

export const ActivityWindowing = createContext(false)
export const ActivityFoldOpen = createContext(true)

type Listener = (entry: IntersectionObserverEntry) => void
const observers = new WeakMap<Element, { observer: IntersectionObserver; listeners: Map<Element, Listener> }>()

function observe(root: Element, element: Element, listener: Listener): () => void {
  let pool = observers.get(root)
  if (!pool) {
    const listeners = new Map<Element, Listener>()
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) listeners.get(entry.target)?.(entry)
    }, { root, rootMargin: '100% 0px' })
    pool = { observer, listeners }
    observers.set(root, pool)
  }
  const { observer, listeners } = pool
  listeners.set(element, listener)
  observer.observe(element)
  return () => {
    observer.unobserve(element)
    listeners.delete(element)
    if (!listeners.size) {
      observer.disconnect()
      observers.delete(root)
    }
  }
}

function canWindow(item: ConversationItem): boolean {
  if (item.status !== 'completed' || item.approvalRequestId || item.approvalState === 'pending') return false
  if (item.type === 'reasoningContent') return true
  if (item.type === 'agentMessage') {
    return !item.questions && !!item.text
      && splitAssistantMessage(item.text, { streaming: false, visualizations: 'render' }).every(part => part.kind === 'markdown')
  }
  if (item.type !== 'toolCall' || item.terminalRunning || item.executionStatus === 'inProgress') return false
  const plan = resolveCoreFallbackPlan(item)
  return plan?.mode === 'collapsible' && !!plan.groupCategory && !isToolItemLive(item, { turnRunning: true })
}

function retain(element: HTMLElement): boolean {
  const doc = element.ownerDocument
  const selection = doc.getSelection()
  return element.contains(doc.activeElement)
    || !!selection && !selection.isCollapsed && selection.getRangeAt(0).intersectsNode(element)
    || element.contains(useResponseSelectionStore.getState().active?.container ?? null)
    || !!element.querySelector('details[open], [aria-expanded="true"], video, audio, iframe')
}

interface ActivityRow {
  key: string
  activity?: ConversationItem[]
  node: ReactNode
}

function ActivityBatch({ rows, pinned, open }: { rows: ActivityRow[]; pinned: boolean; open: boolean }): JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const [height, setHeight] = useState<number>()

  useLayoutEffect(() => {
    if (pinned) {
      setHeight(undefined)
      return
    }
    if (!open || typeof IntersectionObserver === 'undefined') return
    const element = ref.current!
    const root = element.closest('.dc-tool-children, [data-testid="message-stream"]')
    if (!root) return
    return observe(root, element, entry => {
      if (entry.isIntersecting) setHeight(undefined)
      else if (entry.boundingClientRect.height > 0 && !retain(element)) {
        setHeight(entry.boundingClientRect.height / zoomOf(element))
      }
    })
  }, [open, pinned])

  return (
    <div ref={ref} className={styles.batch} style={{ height }}>
      {height == null ? rows.map(row => row.node) : null}
    </div>
  )
}

export function ActivityWindows({ rows, open = true }: { rows: ActivityRow[]; open?: boolean }): ReactNode {
  const enabled = useContext(ActivityWindowing) && rows.length >= MIN_ROWS
  const visible = useContext(ActivityFoldOpen) && open
  const reveal = useToolCallRevealTarget(target => enabled ? target.callId : null)
  const match = useFindStore(state => enabled ? activeFindMatch(state)?.message?.itemId : undefined)
  const result: ReactNode[] = []
  for (let start = 0; start < rows.length;) {
    const first = rows[start]
    if (!first.activity) {
      result.push(first.node)
      start++
      continue
    }
    let end = start + 1
    while (end < rows.length && end - start < BATCH_SIZE && rows[end].activity) end++
    const batch = rows.slice(start, end)
    const pinned = !enabled || batch.length === 1 || batch.some(row => row.activity?.some(item =>
      item.id === match || item.toolCallId === reveal || !canWindow(item)))
    result.push(<ActivityBatch key={first.key} rows={batch} pinned={pinned} open={visible} />)
    start = end
  }
  return result
}

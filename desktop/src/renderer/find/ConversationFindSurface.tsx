import { useCallback } from 'react'
import { collectTextNodes, rangesIn, revealRange } from './decorate'
import { useFindSurface } from './useFindSurface'
import { useFindStore } from '../stores/findStore'
import type { ConversationTurn } from '../types/conversation'
import type { FindMatch, FindSegment } from './types'
import { isVisibleUserMessage } from '../utils/visibleUserMessage'

export const FIND_SEGMENT_ATTRIBUTE = 'data-find-segment'

export interface ConversationFindSurfaceProps {
  threadId: string | null
  getContainer: () => HTMLElement | null
  contentKey: string | number
  turns?: readonly ConversationTurn[]
  activeTurnId?: string | null
  streamingMessage?: string
  revealTurn?: (turnId: string) => Promise<HTMLElement | null>
}

function modelTurnTextSegments(
  turn: ConversationTurn,
  activeTurnId: string | null | undefined,
  streamingMessage: string | undefined
): string[] {
  const texts: string[] = []
  for (const item of turn.items) {
    if (isVisibleUserMessage(item) && item.text?.trim()) {
      texts.push(item.text)
    } else if (item.type === 'agentMessage' && item.text?.trim()) {
      texts.push(item.text)
    }
  }
  if (turn.id === activeTurnId && streamingMessage?.trim()) {
    texts.push(streamingMessage)
  }
  return texts
}

function parseTurnSegmentKey(segmentKey: string): { turnId: string; blockIndex: number } | null {
  if (!segmentKey.startsWith('turn:')) return null
  const rest = segmentKey.slice('turn:'.length)
  const sep = rest.lastIndexOf(':')
  if (sep < 0) return null
  return {
    turnId: rest.slice(0, sep),
    blockIndex: Number(rest.slice(sep + 1))
  }
}

function findRenderedTurn(container: HTMLElement | null, turnId: string): HTMLElement | null {
  if (!container) return null
  for (const node of container.querySelectorAll<HTMLElement>('[data-turn-id]')) {
    if (node.dataset.turnId === turnId) return node
  }
  return null
}

export function ConversationFindSurface({
  threadId,
  getContainer,
  contentKey,
  turns,
  activeTurnId,
  streamingMessage,
  revealTurn
}: ConversationFindSurfaceProps): null {
  const blocksIn = useCallback((root: HTMLElement | null): HTMLElement[] => (
    root === null ? [] : [...root.querySelectorAll<HTMLElement>(`[${FIND_SEGMENT_ATTRIBUTE}]`)]
  ), [])

  const getSegments = useCallback((): FindSegment[] => {
    const container = getContainer()
    if (!turns || turns.length === 0) {
      return blocksIn(container).map((block, index) => ({
        key: String(index),
        text: collectTextNodes(block).map((node) => node.data).join('')
      }))
    }

    const renderedByTurnId = new Map<string, HTMLElement>()
    if (container) {
      for (const node of container.querySelectorAll<HTMLElement>('[data-turn-id]')) {
        if (node.dataset.turnId) renderedByTurnId.set(node.dataset.turnId, node)
      }
    }

    const segments: FindSegment[] = []
    for (const turn of turns) {
      const rendered = renderedByTurnId.get(turn.id)
      if (rendered) {
        const blocks = blocksIn(rendered)
        if (blocks.length > 0) {
          blocks.forEach((block, index) => {
            segments.push({
              key: `turn:${turn.id}:${index}`,
              text: collectTextNodes(block).map((node) => node.data).join('')
            })
          })
          continue
        }
      }
      const modelTexts = modelTurnTextSegments(turn, activeTurnId, streamingMessage)
      modelTexts.forEach((text, index) => {
        segments.push({
          key: `turn:${turn.id}:${index}`,
          text
        })
      })
    }
    return segments
  }, [activeTurnId, blocksIn, getContainer, streamingMessage, turns])

  const resolveElement = useCallback((match: FindMatch): HTMLElement | null => {
    const container = getContainer()
    const parsed = parseTurnSegmentKey(match.segmentKey)
    if (!parsed) return blocksIn(container)[Number(match.segmentKey)] ?? null
    const turnEl = findRenderedTurn(container, parsed.turnId)
    if (!turnEl) return null
    const blocks = blocksIn(turnEl)
    return blocks[parsed.blockIndex] ?? blocks[0] ?? turnEl
  }, [blocksIn, getContainer])

  const reveal = useCallback((match: FindMatch): void => {
    const parsed = parseTurnSegmentKey(match.segmentKey)
    const centerOccurrence = (targetEl: HTMLElement | null): void => {
      if (!targetEl) return
      const query = useFindStore.getState().query.trim()
      if (query.length > 0) {
        const hits = rangesIn(targetEl, query)
        const range = hits[match.occurrence] ?? hits[0]
        if (range) {
          revealRange(range)
          return
        }
      }
      targetEl.scrollIntoView({ block: 'center', behavior: 'instant' })
    }

    if (!parsed || !revealTurn) return
    const existing = resolveElement(match)
    if (existing) {
      centerOccurrence(existing)
      return
    }
    void revealTurn(parsed.turnId).then((turnEl) => {
      const resolved = resolveElement(match) ?? turnEl
      centerOccurrence(resolved)
    })
  }, [resolveElement, revealTurn])

  useFindSurface({
    id: threadId === null ? undefined : `conversation:${threadId}`,
    domain: 'conversation',
    priority: 10,
    getSegments,
    getContainer,
    reveal: revealTurn ? reveal : undefined,
    resolveElement,
    contentKey
  })

  return null
}

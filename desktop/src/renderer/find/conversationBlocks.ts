import { rangesIn } from './decorate'

export function messageKey(turnId: string, itemId: string): string {
  return JSON.stringify([turnId, itemId])
}

export function conversationBlocks(container: HTMLElement): Map<string, HTMLElement[]> {
  const blocks = new Map<string, HTMLElement[]>()
  for (const block of container.querySelectorAll<HTMLElement>('[data-find-segment]')) {
    if (block.closest('[inert], [hidden], [aria-hidden="true"], [data-find-skip]')) continue
    const turn = block.closest<HTMLElement>('[data-turn-id]')
    const key = messageKey(turn?.dataset.turnId ?? '', block.dataset.findSegment!)
    const parts = blocks.get(key) ?? []
    parts.push(block)
    blocks.set(key, parts)
  }
  return blocks
}

export function messageRanges(blocks: HTMLElement[], query: string): Range[] {
  return blocks.flatMap(block => rangesIn(block, query))
}

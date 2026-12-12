import { describe, expect, it } from 'vitest'
import {
  clampFloatingSize,
  extractLatestAssistantPreview,
  resolveFloatingDropTarget
} from '../components/layout/floatingChatGeometry'
import type { ConversationTurn } from '../types/conversation'

describe('floatingChatGeometry', () => {
  it('clamps floating size to viewport and minimum bounds', () => {
    const clamped = clampFloatingSize(
      { width: 900, height: 900 },
      { width: 1000, height: 600 },
      'bottom-right',
      false,
      140
    )
    expect(clamped.width).toBe(620)
    expect(clamped.height).toBe(524)

    const minClamped = clampFloatingSize(
      { width: 200, height: 100 },
      { width: 1000, height: 600 },
      'bottom-right',
      false,
      140
    )
    expect(minClamped.width).toBe(340)
    expect(minClamped.height).toBe(340)
  })

  it('resolves right-pane split-view dock, corner minimize, and snap zones', () => {
    const viewport = { width: 1000, height: 700 }

    expect(resolveFloatingDropTarget({ x: 970, y: 340 }, viewport, false)).toEqual({
      target: 'right-pane',
      dock: 'bottom-right',
      shouldMinimize: false,
      isRightPane: true
    })

    expect(resolveFloatingDropTarget({ x: 960, y: 660 }, viewport, false)).toEqual({
      target: 'bubble-bottom-right',
      dock: 'bottom-right',
      shouldMinimize: true,
      isRightPane: false
    })

    expect(resolveFloatingDropTarget({ x: 500, y: 520 }, viewport, false)).toEqual({
      target: 'bottom-center',
      dock: 'bottom-center',
      shouldMinimize: false,
      isRightPane: false
    })

    expect(resolveFloatingDropTarget({ x: 180, y: 140 }, viewport, false)).toEqual({
      target: 'top-left',
      dock: 'top-left',
      shouldMinimize: false,
      isRightPane: false
    })
  })

  it('extracts a clean plain-text preview from the latest assistant turn', () => {
    const turns = [
      {
        id: 't1',
        items: [
          { id: 'i1', type: 'agentMessage', text: ['**Updated** `PricingCard.css`.', '```css', '.a { color: red; }', '```', 'Verified layout.'].join('\n') }
        ]
      }
    ] as unknown as ConversationTurn[]

    expect(extractLatestAssistantPreview(turns)).toEqual({
      turnId: 't1',
      text: 'Updated PricingCard.css . Verified layout.'
    })
  })
})

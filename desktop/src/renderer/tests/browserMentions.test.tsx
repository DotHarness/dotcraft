import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { LocaleProvider } from '../contexts/LocaleContext'
import { FileSearchPopover } from '../components/conversation/FileSearchPopover'
import { segmentsFromNativeInputParts } from '../components/conversation/parseUserMessageSegments'
import { parseComposerTextWithCatalog, stringifyComposerDraftSegments } from '../components/conversation/richInputSerialization'
import { buildComposerInputParts } from '../utils/composeInputParts'
import { browserTabMention } from '../utils/browserMentions'
import { buildComposerHistory } from '../utils/composerHistory'
import { createOptimisticUserMessage } from '../utils/inputPresentation'
import type { ComposerDraftSegment } from '../types/composerDraft'
import type { ConversationTurn } from '../types/conversation'
import { installDesktopApiMock } from './desktopApiMock'

const segments: ComposerDraftSegment[] = [
  { type: 'browser', family: 'edge' },
  { type: 'text', value: ' check the order status' }
]

describe('browser mentions', () => {
  it('sends a browser chip as a mentionRef naming the browser family', () => {
    const { inputParts } = buildComposerInputParts({ text: '', segments })

    expect(inputParts).toEqual([
      { type: 'mentionRef', name: 'Edge', path: 'plugin://browser@dotcraft-bundled?browserFamily=edge' },
      { type: 'text', text: ' check the order status' }
    ])
    expect(segmentsFromNativeInputParts(inputParts)[0]).toEqual({ type: 'browserRef', mention: { type: 'browser', family: 'edge' } })
  })

  it('restores a mention of another plugin as a pluginRef chip', () => {
    expect(segmentsFromNativeInputParts([{ type: 'mentionRef', name: 'Demo', path: 'plugin://demo@market' }]))
      .toEqual([{ type: 'pluginRef', pluginKey: 'demo@market', name: 'Demo' }])
  })

  it('restores the chip from history and from its serialized link', () => {
    const { inputParts } = buildComposerInputParts({ text: '', segments })
    const turn: ConversationTurn = {
      id: 'turn',
      threadId: 'thread',
      status: 'completed',
      startedAt: '2026-12-01T00:00:00Z',
      items: [createOptimisticUserMessage(inputParts, '', 'message')]
    }

    expect(buildComposerHistory([turn], 'thread')[0]!.segments).toEqual(segments)
    expect(parseComposerTextWithCatalog(stringifyComposerDraftSegments(segments), {})).toEqual(segments)
  })

  it('lists matching browsers above files and selects one with Enter', async () => {
    installDesktopApiMock({
      settings: { get: async () => ({ locale: 'en' }) },
      workspace: { searchFiles: async () => ({ files: [], indexStatus: 'ready' }) }
    })
    const onSelect = vi.fn()
    render(
      <LocaleProvider>
        <FileSearchPopover
          query="ed"
          visible
          workspacePath="/workspace"
          onSelect={vi.fn()}
          onComplete={vi.fn()}
          onDismiss={vi.fn()}
          browserMentions={{ browsers: ['chrome', 'edge'], tabs: [], load: vi.fn(), onSelect }}
        />
      </LocaleProvider>
    )

    const options = await screen.findAllByRole('option')
    expect(options).toHaveLength(1)
    expect(options[0]!.textContent).toContain('Edge')

    act(() => { fireEvent.keyDown(window, { key: 'Enter' }) })
    expect(onSelect).toHaveBeenCalledWith({ type: 'browser', family: 'edge' })
  })

  it('leaves a tab link with an invalid address as text', () => {
    const text = '[@Broken](plugin://browser@dotcraft-bundled?browserTab=tab-1&url=http%3A%2F%2F)'
    expect(parseComposerTextWithCatalog(text, {}).some(({ type }) => type === 'browserTab')).toBe(false)
  })

  it('round-trips a tab whose title and address contain link syntax', () => {
    const mention = browserTabMention({ id: 'tab-1', title: '[Draft] 订单 (new)\n`v2`', currentUrl: 'https://example.com/a(b)?q=x y&next=1#part' })
    const draft: ComposerDraftSegment[] = [mention, { type: 'text', value: ' summarize this' }]
    const { inputParts } = buildComposerInputParts({ text: '', segments: draft })

    expect(inputParts[0]).toMatchObject({ type: 'mentionRef', name: 'Draft 订单 (new) v2' })
    expect(segmentsFromNativeInputParts(inputParts)[0]).toEqual({ type: 'browserRef', mention })
    expect(parseComposerTextWithCatalog(stringifyComposerDraftSegments(draft), {})).toEqual(draft)
  })
})

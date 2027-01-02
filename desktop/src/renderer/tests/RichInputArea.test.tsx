import { createRef } from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { RichInputArea, type RichInputAreaHandle } from '../components/conversation/RichInputArea'
import {
  FILE_REF_CLASS,
  SKILL_REF_CLASS
} from '../components/conversation/richInputConstants'

function linearize(root: Node): string {
  let out = ''
  const walk = (node: Node): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      out += node.textContent ?? ''
      return
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return
    const el = node as HTMLElement
    if (
      el.classList.contains(FILE_REF_CLASS) ||
      el.classList.contains(SKILL_REF_CLASS) ||
      el.tagName === 'BR'
    ) {
      out += ' '
      return
    }
    for (const child of Array.from(node.childNodes)) {
      walk(child)
    }
  }
  walk(root)
  return out
}

function getSelectionRange(root: HTMLElement): { start: number; end: number } | null {
  const selection = window.getSelection()
  if (!selection || selection.rangeCount === 0) return null
  const range = selection.getRangeAt(0)
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return null

  const beforeStart = document.createRange()
  beforeStart.selectNodeContents(root)
  beforeStart.setEnd(range.startContainer, range.startOffset)
  const beforeEnd = document.createRange()
  beforeEnd.selectNodeContents(root)
  beforeEnd.setEnd(range.endContainer, range.endOffset)

  const startContainer = document.createElement('div')
  startContainer.appendChild(beforeStart.cloneContents())
  const endContainer = document.createElement('div')
  endContainer.appendChild(beforeEnd.cloneContents())
  return {
    start: linearize(startContainer).length,
    end: linearize(endContainer).length
  }
}

describe('RichInputArea selection helpers', () => {
  it('round-trips linear selection offsets for content with tags', () => {
    const ref = createRef<RichInputAreaHandle>()

    render(
      <RichInputArea
        ref={ref}
        onSubmit={vi.fn()}
      />
    )

    act(() => {
      ref.current?.setContent({
        segments: [
          { type: 'text', value: 'A' },
          { type: 'file', relativePath: 'src/foo.ts' },
          { type: 'text', value: 'B' },
          { type: 'skill', skillName: 'review' },
          { type: 'text', value: 'C' },
          { type: 'skill', skillName: 'memory' }
        ]
      })
      ref.current?.setSelectionRange({ start: 4, end: 4 })
    })

    const textbox = screen.getByRole('textbox')
    expect(ref.current?.getSelectionRange()).toEqual({ start: 4, end: 4 })
    expect(getSelectionRange(textbox)).toEqual({ start: 4, end: 4 })
  })

  it('clamps oversized selection ranges to the end of the content', () => {
    const ref = createRef<RichInputAreaHandle>()

    render(
      <RichInputArea
        ref={ref}
        onSubmit={vi.fn()}
      />
    )

    act(() => {
      ref.current?.setPlainText('abc')
      ref.current?.setSelectionRange({ start: 99, end: 120 })
    })

    expect(ref.current?.getSelectionRange()).toEqual({ start: 3, end: 3 })
  })

})

describe('RichInputArea keyboard submit behavior', () => {
  it('submits on plain Enter but not Shift+Enter', () => {
    const onSubmit = vi.fn()

    render(<RichInputArea onSubmit={onSubmit} />)

    const textbox = screen.getByRole('textbox')
    expect(fireEvent.keyDown(textbox, { key: 'Enter', shiftKey: true })).toBe(true)
    expect(onSubmit).not.toHaveBeenCalled()

    expect(fireEvent.keyDown(textbox, { key: 'Enter' })).toBe(false)
    expect(onSubmit).toHaveBeenCalledTimes(1)
  })

  it('lets Enter confirm active IME composition without submitting or preventing default', () => {
    const onSubmit = vi.fn()

    render(<RichInputArea onSubmit={onSubmit} />)

    const textbox = screen.getByRole('textbox')
    fireEvent.compositionStart(textbox)

    expect(fireEvent.keyDown(textbox, { key: 'Enter' })).toBe(true)
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('treats native composing Enter and keyCode 229 as IME confirmation', () => {
    const onSubmit = vi.fn()

    render(<RichInputArea onSubmit={onSubmit} />)

    const textbox = screen.getByRole('textbox')
    expect(fireEvent.keyDown(textbox, { key: 'Enter', isComposing: true })).toBe(true)
    expect(fireEvent.keyDown(textbox, { key: 'Enter', keyCode: 229 })).toBe(true)
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('ignores the Enter immediately after composition ends, then allows the next Enter to submit', () => {
    const onSubmit = vi.fn()

    render(<RichInputArea onSubmit={onSubmit} />)

    const textbox = screen.getByRole('textbox')
    fireEvent.compositionStart(textbox)
    fireEvent.compositionEnd(textbox)

    expect(fireEvent.keyDown(textbox, { key: 'Enter' })).toBe(true)
    expect(onSubmit).not.toHaveBeenCalled()

    expect(fireEvent.keyDown(textbox, { key: 'Enter' })).toBe(false)
    expect(onSubmit).toHaveBeenCalledTimes(1)
  })
})

describe('RichInputArea history navigation', () => {
  function setup(text: string, caret: number, active = false) {
    const ref = createRef<RichInputAreaHandle>()
    const onHistoryNavigate = vi.fn(() => true)
    render(
      <RichInputArea
        ref={ref}
        onSubmit={vi.fn()}
        onHistoryNavigate={onHistoryNavigate}
        historyNavigationActive={active}
      />
    )
    act(() => {
      ref.current?.setPlainText(text)
      ref.current?.setSelectionRange({ start: caret, end: caret })
    })
    return { textbox: screen.getByRole('textbox'), onHistoryNavigate }
  }

  it('recalls the previous message from an empty composer', () => {
    const { textbox, onHistoryNavigate } = setup('', 0)
    expect(fireEvent.keyDown(textbox, { key: 'ArrowUp' })).toBe(false)
    expect(onHistoryNavigate).toHaveBeenCalledWith('previous')
  })

  it('treats the line break left by deleting all text as empty', () => {
    const { textbox, onHistoryNavigate } = setup('', 0)
    textbox.replaceChildren(document.createElement('br'))
    window.getSelection()?.collapse(textbox, 0)
    fireEvent.keyDown(textbox, { key: 'ArrowUp' })
    expect(onHistoryNavigate).toHaveBeenCalledWith('previous')
  })

  it.each([
    ['a draft without line breaks', 'one long draft that wraps', 25],
    ['the start of a multi-line draft', 'first\nsecond', 0]
  ])('leaves the arrow keys to the caret in %s', (_, text, caret) => {
    const { textbox, onHistoryNavigate } = setup(text, caret)
    expect(fireEvent.keyDown(textbox, { key: 'ArrowUp' })).toBe(true)
    expect(fireEvent.keyDown(textbox, { key: 'ArrowDown' })).toBe(true)
    expect(onHistoryNavigate).not.toHaveBeenCalled()
  })

  it('steps through recalled messages only with the caret at the end', () => {
    const { textbox, onHistoryNavigate } = setup('first\nsecond', 12, true)
    fireEvent.keyDown(textbox, { key: 'ArrowUp' })
    fireEvent.keyDown(textbox, { key: 'ArrowDown' })
    expect(onHistoryNavigate.mock.calls).toEqual([['previous'], ['next']])

    const range = document.createRange()
    range.setStart(textbox, 0)
    window.getSelection()?.removeAllRanges()
    window.getSelection()?.addRange(range)
    expect(fireEvent.keyDown(textbox, { key: 'ArrowUp' })).toBe(true)
    expect(onHistoryNavigate).toHaveBeenCalledTimes(2)
  })
})

describe('RichInputArea catalog-aware paste parsing', () => {
  it('keeps unmatched slash and skill tokens as plain text when pasted', () => {
    const ref = createRef<RichInputAreaHandle>()

    render(
      <RichInputArea
        ref={ref}
        onSubmit={vi.fn()}
        refCatalog={{
          skills: [{ name: 'memory' }]
        }}
      />
    )

    act(() => {
      ref.current?.setPlainText('')
      ref.current?.setSelectionRange({ start: 0, end: 0 })
    })

    const textbox = screen.getByRole('textbox')
    fireEvent.paste(textbox, {
      clipboardData: {
        items: [],
        getData: (type: string) => type === 'text/plain' ? '$unknown /unknown' : ''
      }
    })

    expect(textbox.querySelector(`.${SKILL_REF_CLASS}`)).toBeNull()
    expect(ref.current?.getText()).toBe('$unknown /unknown')
  })

  it('turns catalog-matched pasted tokens into skill tags', () => {
    const ref = createRef<RichInputAreaHandle>()

    render(
      <RichInputArea
        ref={ref}
        onSubmit={vi.fn()}
        refCatalog={{
          skills: [{ name: 'memory' }]
        }}
      />
    )

    act(() => {
      ref.current?.setPlainText('')
      ref.current?.setSelectionRange({ start: 0, end: 0 })
    })

    const textbox = screen.getByRole('textbox')
    fireEvent.paste(textbox, {
      clipboardData: {
        items: [],
        getData: (type: string) => type === 'text/plain' ? '/memory $memory' : ''
      }
    })

    expect(textbox.querySelector(`.${SKILL_REF_CLASS}`)).not.toBeNull()
    expect(ref.current?.getSegments()).toEqual([
      { type: 'skill', skillName: 'memory' },
      { type: 'text', value: '\u00a0 ' },
      { type: 'skill', skillName: 'memory' },
      { type: 'text', value: '\u00a0' }
    ])
  })

  it('keeps a pasted app link as text, so that it cannot allow the app', () => {
    const ref = createRef<RichInputAreaHandle>()
    render(<RichInputArea ref={ref} onSubmit={vi.fn()} />)
    act(() => {
      ref.current?.setPlainText('')
      ref.current?.setSelectionRange({ start: 0, end: 0 })
    })
    const link = '[@Example](plugin://computer@dotcraft-bundled?app=C%3A%5Cexample.exe)'

    fireEvent.paste(screen.getByRole('textbox'), {
      clipboardData: { items: [], getData: (type: string) => type === 'text/plain' ? `${link} go` : '' }
    })

    const segments = ref.current?.getSegments() ?? []
    expect(segments.every((segment) => segment.type === 'text')).toBe(true)
    expect(ref.current?.getText()).toContain(link)
  })
})


describe('long pasted text handoff', () => {
  it.each([4_999, 5_000, 120_000])('hands off %i characters before editor truncation', (length) => {
    const onPasteText = vi.fn(() => true)
    const onOversized = vi.fn()
    render(<RichInputArea onSubmit={vi.fn()} onPasteText={onPasteText} onPasteTextOversized={onOversized} />)
    const textbox = screen.getByRole('textbox')
    const text = 'x'.repeat(length)
    fireEvent.paste(textbox, { clipboardData: { items: [], getData: (type: string) => type === 'text/plain' ? text : '' } })
    if (length >= 5_000) {
      expect(onPasteText).toHaveBeenCalledWith(text)
      expect(textbox.textContent).toBe('')
    } else expect(onPasteText).not.toHaveBeenCalled()
    expect(onOversized).not.toHaveBeenCalled()
  })
})

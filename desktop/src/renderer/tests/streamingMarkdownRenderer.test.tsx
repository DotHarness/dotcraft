import { fireEvent, render, waitFor } from '@testing-library/react'
import ReactMarkdown from 'react-markdown'
import { describe, expect, it, vi } from 'vitest'
import { MarkdownRenderer } from '../components/conversation/MarkdownRenderer'
import { LocaleProvider } from '../contexts/LocaleContext'
import { conversationBlocks, messageKey, messageRanges } from '../find/conversationBlocks'

vi.mock('react-markdown', { spy: true })

function message(content: string, streaming = true): JSX.Element {
  return (
    <LocaleProvider loadSettings={false}>
      <MarkdownRenderer content={content} findMessageId="reply" streaming={streaming} linkMode="external" />
    </LocaleProvider>
  )
}

describe('streaming Markdown', () => {
  it('parses only the growing paragraph and preserves find and selection across finished paragraphs', () => {
    const prefix = 'Use `alpha`\n\n**beta**\n\n'
    const { container, rerender } = render(message(prefix + 'Next `par'))
    const blocks = conversationBlocks(container).get(messageKey('', 'reply'))!
    const [match] = messageRanges(blocks, 'alpha\nbeta')
    const selection = window.getSelection()!
    selection.addRange(match)

    const parse = vi.mocked(ReactMarkdown).mockClear()
    const source = prefix + 'Next `partial'
    rerender(message(source))
    expect(parse.mock.calls.map(([props]) => props.children)).toEqual(['Next `partial`'])
    expect(selection.toString()).toBe('alpha\nbeta')
    expect(messageRanges(blocks, 'beta\nNext partial')).toHaveLength(1)

    const withList = source + '`\n\n- `unfinished'
    rerender(message(withList))
    expect(selection.toString()).toBe('alpha\nbeta')

    parse.mockClear()
    rerender(message(withList, false))
    expect(parse.mock.calls.map(([props]) => props.children)).toEqual([withList])
    expect(container.textContent).toContain('`unfinished')
  })

  it('resolves an earlier link when its definition arrives after other paragraphs', () => {
    const source = 'Intro\n\nRead [details][id].\n\nMore'
    const view = render(message('Intro\n\nRead '))
    view.rerender(message(source))
    expect(view.queryByRole('link')).toBeNull()
    view.rerender(message(source + '\n\n[id]: https://example.test/notes'))
    expect(view.getByRole('link')).toHaveAttribute('href', 'https://example.test/notes')
  })

  it('copies the original TeX together with the preceding paragraph', async () => {
    const { container } = render(message('Result\n\nValue \\(x^2\\)'))
    await waitFor(() => expect(container.querySelector('annotation')).not.toBeNull())
    window.getSelection()!.selectAllChildren(container)
    const setData = vi.fn()
    fireEvent.copy(container.querySelector('p')!, { clipboardData: { setData } })
    expect(setData).toHaveBeenCalledWith('text/plain', 'Result\n\nValue \\(x^2\\)')
  })
})

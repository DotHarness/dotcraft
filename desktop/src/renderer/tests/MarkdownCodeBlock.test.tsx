import { act, fireEvent, render, renderHook, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MarkdownRenderer } from '../components/conversation/MarkdownRenderer'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CodeBlock, HighlightedCode } from '../components/conversation/MarkdownCodeBlock'
import { LocaleProvider } from '../contexts/LocaleContext'
import { HighlightProvider, plainLines, useFenceHighlight, type FileHighlightRequest } from '../highlight'
import type { HighlightBackend } from '../highlight/pool/backend'
import type { HighlightResultMessage } from '../highlight/pool/protocol'

function fixture() {
  const jobs: { request: FileHighlightRequest; finish: () => void }[] = []
  const backend: HighlightBackend = {
    state: 'initialized',
    totalSlots: 2,
    freeSlots: 2,
    busySlots: 0,
    workersFailed: false,
    ready: vi.fn().mockResolvedValue(undefined),
    terminateWorkers: vi.fn(),
    terminate: vi.fn(),
    run(task) {
      if (task.type !== 'file') throw new Error('Expected file highlight')
      const { id, request } = task
      const { promise, resolve } = Promise.withResolvers<HighlightResultMessage>()
      jobs.push({
        request,
        finish: () => resolve({
          type: 'result', requestType: 'file', id,
          result: { lines: plainLines(request.contents), highlighted: true }
        })
      })
      return promise
    }
  }
  function wrapper({ children }: { children: ReactNode }) {
    return <HighlightProvider backend={backend}>{children}</HighlightProvider>
  }
  return { jobs, backend, wrapper }
}

afterEach(() => vi.unstubAllGlobals())

describe('Markdown code highlighting', () => {
  it('keeps source and copy available until the block approaches the message viewport', async () => {
    const { jobs, backend, wrapper } = fixture()
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    let intersect: (visible: boolean) => void
    vi.stubGlobal('IntersectionObserver', class {
      constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
        intersect = isIntersecting => callback([{ isIntersecting }])
      }
      observe() {}
      disconnect() {}
    })
    const source = 'const a = 1\r\nconst b = 2\r\n'
    const { container } = render(
      <LocaleProvider loadSettings={false}>
        <div data-testid="message-stream">
          <CodeBlock><HighlightedCode className="language-ts">{source}</HighlightedCode></CodeBlock>
        </div>
      </LocaleProvider>, { wrapper }
    )
    act(() => intersect(false))
    expect(backend.ready).not.toHaveBeenCalled()
    expect(jobs).toHaveLength(0)
    expect(container.querySelector('code')?.textContent).toBe(source)
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Copy code' })) })
    expect(writeText).toHaveBeenCalledWith(source)

    act(() => intersect(true))
    expect(jobs).toHaveLength(1)
    expect(jobs[0].request.contents).toBe(source)
    await act(async () => jobs[0].finish())
    expect(container.querySelector('code')?.textContent).toBe(source)
  })

  it('coalesces streaming work without delaying the text and caches only the completed fence', async () => {
    vi.useFakeTimers()
    const { jobs, wrapper } = fixture()
    const code = (text: string, streaming = true) => (
      <LocaleProvider loadSettings={false}>
        <MarkdownRenderer content={'```ts\n' + text} streaming={streaming} />
      </LocaleProvider>
    )
    const view = render(code('let'), { wrapper })
    expect(jobs[0].request.contents).toBe('let')
    expect(jobs[0].request.cacheKey).toBeUndefined()
    act(() => vi.advanceTimersByTime(60))
    view.rerender(code('let x'))
    await act(async () => jobs[0].finish())
    expect(view.container.querySelector('code')?.textContent).toBe('let x\n')
    act(() => vi.advanceTimersByTime(59))
    view.rerender(code('let x = 1'))
    expect(view.container.querySelector('code')?.textContent).toBe('let x = 1\n')
    expect(jobs).toHaveLength(1)
    act(() => vi.advanceTimersByTime(1))
    expect(jobs[1].request.contents).toBe('let x = 1')
    expect(jobs[1].request.cacheKey).toBeUndefined()
    await act(async () => jobs[1].finish())

    view.rerender(code('let x = 1', false))
    expect(jobs[2].request.cacheKey).toBeDefined()
    await act(async () => jobs[2].finish())
    view.rerender(null)
    view.rerender(code('let x = 1', false))
    expect(jobs).toHaveLength(3)
    expect(view.container.querySelector('code')?.textContent).toBe('let x = 1\n')
  })

  it('reuses a closed fence while a second fence opens and closes', async () => {
    const { jobs, wrapper } = fixture()
    const first = 'Introduction\n\n```ts\nconst a = 1\n```'
    const both = first + '\n\n```ts\nconst b = 2'
    const message = (content: string) => (
      <LocaleProvider loadSettings={false}>
        <MarkdownRenderer content={content} streaming />
      </LocaleProvider>
    )
    const view = render(message(first), { wrapper })
    expect(jobs[0].request.cacheKey).toBeDefined()
    await act(async () => jobs[0].finish())
    fireEvent.click(screen.getByRole('button', { name: 'Disable word wrap' }))

    view.rerender(message(both))
    expect(jobs[1].request.cacheKey).toBeUndefined()
    await act(async () => jobs[1].finish())
    view.rerender(message(both + '\n```'))
    expect(jobs).toHaveLength(3)
    expect(jobs[2].request.contents).toContain('const b = 2')
    expect(jobs[2].request.cacheKey).toBeDefined()
    expect(screen.getByRole('button', { name: /word wrap/i, pressed: false })).toBeInTheDocument()
    await act(async () => jobs[2].finish())
  })

  it('accepts only matching prefixes and ignores superseded results and unmounted timers', async () => {
    vi.useFakeTimers()
    const { jobs, wrapper } = fixture()
    const view = renderHook((text: string) => useFenceHighlight('javascript', text, true), {
      initialProps: 'one', wrapper
    })
    view.rerender('two')
    act(() => vi.advanceTimersByTime(120))
    await act(async () => jobs[1].finish())
    await act(async () => jobs[0].finish())
    expect(view.result.current?.contents).toBe('two')
    view.rerender('two more')
    expect(view.result.current?.contents).toBe('two')
    view.rerender('rewritten')
    expect(view.result.current).toBeUndefined()
    view.unmount()
    vi.advanceTimersByTime(120)
    expect(jobs).toHaveLength(2)
  })
})

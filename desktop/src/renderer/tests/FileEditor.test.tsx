import { act, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderMermaidSvg } from '../components/conversation/MermaidDiagram'
import { FileEditor } from '../components/detail/viewers/FileEditor'
import { canPreviewFileReview } from '../components/detail/viewers/FileReview'
import { LocaleProvider } from '../contexts/LocaleContext'
import { useDetailPanelStore } from '../stores/detailPanelStore'
import { useFileEditorStore } from '../stores/fileEditorStore'
import { installDesktopApiMock } from './desktopApiMock'
import type { FileNavigationHint, ReadTextResult, WriteTextParams } from '../../shared/viewer/types'

vi.mock('../components/conversation/MermaidDiagram', () => ({
  renderMermaidSvg: vi.fn(async () => '<svg aria-label="diagram"></svg>')
}))

const store = () => useFileEditorStore.getState()
const markdown =
  '# Heading\n\n**bold** and *italic* and ~~gone~~ with `inline`\n\n> quote\n\n- [x] item\n\n| A | B |\n| --- | --- |\n| x | y |\n\n```ts\nconst a = 1\n```\n\n```mermaid\nflowchart LR\n  A --> B\n```'

describe('FileEditor integration', () => {
  let disk: ReadTextResult
  const writeText = vi.fn()
  beforeEach(() => {
    vi.mocked(renderMermaidSvg).mockClear()
    disk = {
      text: markdown,
      truncated: false,
      encoding: 'utf-8',
      mtimeMs: 1,
      sizeBytes: markdown.length,
      hasUtf8Bom: false,
      lineEnding: 'lf'
    }
    writeText.mockReset().mockImplementation(async (request: WriteTextParams) => {
      disk = { ...disk, text: request.text, mtimeMs: disk.mtimeMs + 1 }
      return { outcome: 'saved', mtimeMs: disk.mtimeMs, sizeBytes: disk.text.length }
    })
    installDesktopApiMock({
      workspace: {
        viewer: {
          readText: vi.fn(async () => ({ ...disk })),
          writeText,
          watchText: vi.fn(async () => () => {})
        }
      }
    })
    Range.prototype.getClientRects = () => [] as unknown as DOMRectList
    Range.prototype.getBoundingClientRect = () => new DOMRect()
  })
  afterEach(() => {
    act(() => {
      for (const id of store().sessions.keys()) store().discard(id)
    })
  })

  it('bounds review by UTF-8 bytes and line count, keeping boundary values previewable', () => {
    expect(canPreviewFileReview('a'.repeat(256 * 1024))).toBe(true)
    expect(canPreviewFileReview('a'.repeat(256 * 1024 + 1))).toBe(false)
    expect(canPreviewFileReview('文'.repeat(90000))).toBe(false)
    expect(canPreviewFileReview(Array(5000).fill('a').join('\n'))).toBe(true)
    expect(canPreviewFileReview(Array(5001).fill('a').join('\n'))).toBe(false)
  })
  it('shows an HTML file as a page and opens its source for a line or a source request', async () => {
    const create = vi.fn(async () => ({}))
    const destroy = vi.fn()
    Object.assign(window.api.workspace.viewer, {
      authorizeFile: async ({ absolutePath }: { absolutePath: string }) => ({ absolutePath }),
      toViewerUrl: async ({ absolutePath }: { absolutePath: string }) => ({ url: `dotcraft-viewer://workspace${absolutePath}` }),
      browser: { create, destroy, setBounds: vi.fn(), setVisible: vi.fn(), onEvent: () => () => {} }
    })
    useDetailPanelStore.setState({ currentThreadId: 'thread', currentWorkspacePath: '/site' })
    const editor = (tabId: string, revision: number, hint?: FileNavigationHint) => (
      <LocaleProvider>
        <FileEditor tabId={tabId} absolutePath="/site/index.html" relativePath="index.html" previewAs="html" wordWrap navigationHint={hint} navigationRevision={revision} />
      </LocaleProvider>
    )
    const { rerender } = render(editor('page', 0))
    await waitFor(() => expect(create).toHaveBeenCalledWith(expect.objectContaining({ initialUrl: 'dotcraft-viewer://workspace/site/index.html', singlePage: true })))
    rerender(editor('page', 1, { source: true }))
    await waitFor(() => expect(store().sessions.get('page')?.mode).toBe('source'))
    expect(destroy).toHaveBeenCalled()

    create.mockClear()
    rerender(editor('line', 0, { line: 3 }))
    await waitFor(() => expect(store().sessions.get('line')?.mode).toBe('source'))
    expect(create).not.toHaveBeenCalled()
  })
})

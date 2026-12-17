import { act, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LocaleProvider } from '../contexts/LocaleContext'
import { FileSearchPopover } from '../components/conversation/FileSearchPopover'
import { segmentsFromNativeInputParts } from '../components/conversation/parseUserMessageSegments'
import { parseComposerTextWithCatalog, stringifyComposerDraftSegments } from '../components/conversation/richInputSerialization'
import { useComposerPluginMentions } from '../components/conversation/useComposerPluginMentions'
import { useConnectionStore } from '../stores/connectionStore'
import { usePluginStore, type PluginEntry } from '../stores/pluginStore'
import { buildComposerInputParts } from '../utils/composeInputParts'
import { buildComposerHistory } from '../utils/composerHistory'
import { createOptimisticUserMessage } from '../utils/inputPresentation'
import type { ComposerDraftSegment } from '../types/composerDraft'
import type { ConversationTurn } from '../types/conversation'
import type { RichInputAreaHandle } from '../components/conversation/RichInputArea'
import { installDesktopApiMock } from './desktopApiMock'

function makePlugin(overrides: Partial<PluginEntry> & { id: string; key: string }): PluginEntry {
  return {
    displayName: overrides.id,
    version: '1.0.0',
    description: '',
    enabled: true,
    installed: true,
    installable: false,
    removable: true,
    source: 'userGlobal',
    rootPath: `/plugins/${overrides.id}`,
    functions: [],
    skills: [],
    mcpServers: [],
    lspServers: [],
    ...overrides
  }
}

afterEach(() => {
  usePluginStore.setState({ plugins: [], catalogStatus: 'pending', selectedPlugin: null })
  useConnectionStore.setState({ capabilities: null })
})

describe('plugin mentions', () => {
  const segments: ComposerDraftSegment[] = [
    { type: 'plugin', pluginKey: 'github@dotcraft-official', name: 'GitHub' },
    { type: 'text', value: ' inspect open PRs' }
  ]

  it('sends a plugin chip as a mentionRef and round-trips through history and serialization', () => {
    const { inputParts } = buildComposerInputParts({ text: '', segments })

    expect(inputParts).toEqual([
      { type: 'mentionRef', name: 'GitHub', path: 'plugin://github@dotcraft-official' },
      { type: 'text', text: ' inspect open PRs' }
    ])
    expect(segmentsFromNativeInputParts(inputParts)).toEqual([
      { type: 'pluginRef', pluginKey: 'github@dotcraft-official', name: 'GitHub' },
      { type: 'text', value: ' inspect open PRs' }
    ])

    const turn: ConversationTurn = {
      id: 'turn',
      threadId: 'thread',
      status: 'completed',
      startedAt: '2026-12-17T00:00:00Z',
      items: [createOptimisticUserMessage(inputParts, '', 'message')]
    }

    expect(buildComposerHistory([turn], 'thread')[0]!.segments).toEqual(segments)
    expect(parseComposerTextWithCatalog(stringifyComposerDraftSegments(segments), {})).toEqual(segments)
  })

  it('includes installed enabled catalog plugins while excluding disabled, uninstalled, channel-only, and browser plugins', () => {
    useConnectionStore.setState({ capabilities: { pluginManagement: true } as never })
    usePluginStore.setState({
      catalogStatus: 'ready',
      plugins: [
        makePlugin({ id: 'github', key: 'github@official', displayName: 'GitHub' }),
        makePlugin({ id: 'unity', key: 'unity@official', displayName: 'Unity' }),
        makePlugin({ id: 'browser', key: 'browser@dotcraft-bundled', displayName: 'Browser' }),
        makePlugin({ id: 'disabled-one', key: 'disabled@official', enabled: false }),
        makePlugin({ id: 'uninstalled-one', key: 'uninstalled@official', installed: false, enabled: false }),
        makePlugin({
          id: 'chat-channel',
          key: 'chat-channel@official',
          channel: { id: 'chat-channel', displayName: 'Chat' } as never
        })
      ]
    })

    const insertPluginTag = vi.fn()
    const richRef = { current: { insertPluginTag } as unknown as RichInputAreaHandle }
    const { result } = renderHook(() => useComposerPluginMentions(richRef))

    expect(result.current?.plugins.map((p) => p.id)).toEqual(['github', 'unity'])
    result.current?.onSelect(result.current.plugins[0]!)
    expect(insertPluginTag).toHaveBeenCalledWith('github@official', 'GitHub')
  })

  it('lists matching plugins above browsers and files and selects one with Enter', async () => {
    installDesktopApiMock({
      settings: { get: async () => ({ locale: 'en' }) },
      workspace: {
        searchFiles: async () => ({
          files: [{ name: 'github.ts', relativePath: 'src/github.ts', dir: 'src' }],
          indexStatus: 'ready'
        })
      }
    })
    const github = makePlugin({
      id: 'github',
      key: 'github@official',
      interface: { displayName: 'GitHub', shortDescription: 'Issues and PRs' }
    })
    const unity = makePlugin({
      id: 'unity',
      key: 'unity@official',
      interface: { displayName: 'Unity', shortDescription: 'Unity Editor tools' }
    })
    const onSelectPlugin = vi.fn()

    render(
      <LocaleProvider>
        <FileSearchPopover
          query="git"
          visible
          workspacePath="/workspace"
          onSelect={vi.fn()}
          onComplete={vi.fn()}
          onDismiss={vi.fn()}
          pluginMentions={{ plugins: [github, unity], load: vi.fn(), onSelect: onSelectPlugin }}
          browserMentions={{ browsers: ['chrome', 'edge'], load: vi.fn(), onSelect: vi.fn() }}
        />
      </LocaleProvider>
    )

    const options = await screen.findAllByRole('option')
    expect(options[0]!.textContent).toContain('GitHub')
    expect(options.some((opt) => opt.textContent?.includes('Unity'))).toBe(false)

    act(() => { fireEvent.keyDown(window, { key: 'Enter' }) })
    expect(onSelectPlugin).toHaveBeenCalledWith(github)
  })
})

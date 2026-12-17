import { act, cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AgentResponseBlock } from '../components/conversation/AgentResponseBlock'
import { UserMessageBlock } from '../components/conversation/UserMessageBlock'
import { LocaleProvider } from '../contexts/LocaleContext'
import { ConversationFindSurface, type ConversationFindSurfaceProps } from '../find/ConversationFindSurface'
import { useFindDecoration } from '../find/useFindDecoration'
import { activeFindMatch, useFindStore } from '../stores/findStore'
import { useConversationStore } from '../stores/conversationStore'
import { openThreadState, releaseThreadState } from '../stores/threadState'
import type { ConversationItem, ConversationTurn } from '../types/conversation'
import { createFakeHistoryServer, loadedTurnIds, openThreadHistory } from './threadHistoryFakeServer'
import { installDesktopApiMock } from './desktopApiMock'

const threadId = 'find'
const find = useFindStore.getState
const conversation = useConversationStore.getState
const at = '2026-01-01T00:00:00Z'

function message(id: string, text: string, extra: Partial<ConversationItem> = {}): ConversationItem {
  return { id, text, createdAt: at, type: 'agentMessage', status: 'completed', ...extra }
}

function turn(items: ConversationItem[]): ConversationTurn {
  return { id: 'turn', startedAt: at, threadId, status: 'completed', items }
}

function Surface({ revealTurn }: Pick<ConversationFindSurfaceProps, 'revealTurn'>) {
  useFindDecoration()
  const turns = useConversationStore(s => s.turns)
  const streaming = useConversationStore(s => s.streamingMessage)
  return <ConversationFindSurface threadId={threadId} getContainer={() => document.body}
    turns={turns} activeTurnId="turn" streamingMessage={streaming} contentKey={streaming.length} revealTurn={revealTurn} />
}

function search(query: string) {
  act(() => {
    if (!find().open) find().openFind()
    find().setQuery(query)
    find().searchNow()
  })
}

beforeEach(() => {
  openThreadState(threadId)
  useFindStore.setState({ query: '' })
})

afterEach(() => {
  cleanup()
  find().closeFind()
  releaseThreadState(threadId)
  document.body.replaceChildren()
})

it('keeps user and split assistant hits stable across mounting and ignores hidden source text', async () => {
  conversation().setTurns([turn([
    message('u', 'hit <system-reminder>hit</system-reminder>', { type: 'userMessage' }),
    message('hidden', 'hit', { type: 'userMessage', triggerKind: 'kickoff' }),
    message('tool', 'hit', { type: 'toolCall' }),
    message('a', '[hit](https://hit.example)\n\n```dotcraft-ui\nhit\n```\n**hit**')
  ])])
  const revealTurn = vi.fn(async () => null)
  render(<Surface revealTurn={revealTurn} />)
  search('hit')
  const ids = find().matches.map(match => match.id)
  expect(find().matches.map(m => [m.message?.itemId, m.occurrence])).toEqual([['u', 0], ['a', 0], ['a', 1]])
  expect(revealTurn).toHaveBeenCalledWith('turn', expect.any(AbortSignal), false)

  const row = document.createElement('div')
  row.innerHTML = `<div data-turn-id="other"><div data-find-segment="a">hit</div>
    <div data-turn-id="turn"><span data-find-segment="u">hit</span>
      <div data-find-segment="a"><i hidden>hit</i>hit</div><div>hit</div>
      <div data-find-segment="a"><b>hit</b></div></div></div>`
  document.body.append(row)
  const scroll = vi.fn()
  row.querySelector('b')!.scrollIntoView = scroll
  act(() => { find().searchNow(); find().goToPrevious() })
  expect(find().matches.map(match => match.id)).toEqual(ids)
  expect(scroll).toHaveBeenCalledOnce()
})

it('opens a folded merged reply and targets its original message rather than its host', async () => {
  installDesktopApiMock({})
  const asked = turn([message('prompt', 'hit', { type: 'userMessage' }), message('progress', 'hit', { phase: 'commentary' })])
  const woken = { ...turn([
    message('wake', 'hit', { type: 'userMessage', triggerKind: 'terminal', triggerStatus: 'completed' }),
    message('done', 'finished', { phase: 'final' })
  ]), id: 'wake' }
  conversation().setTurns([asked, woken])
  const revealTurn = vi.fn(async () => document.body)
  const scroll = vi.fn()
  const original = HTMLElement.prototype.scrollIntoView
  HTMLElement.prototype.scrollIntoView = scroll
  try {
    render(<LocaleProvider loadSettings={false}>
      <Surface revealTurn={revealTurn} />
      <div data-turn-id="turn"><UserMessageBlock messageId="prompt" text="hit" /></div>
      <div data-turn-id="wake"><AgentResponseBlock turn={woken} leadingTurns={[asked]} /></div>
    </LocaleProvider>)
    search('hit')
    expect(find().totalMatches).toBe(2)
    expect(scroll).toHaveBeenCalledTimes(1)
    act(() => find().goToNext())
    await waitFor(() => expect(scroll).toHaveBeenCalledTimes(2))
    expect(revealTurn).toHaveBeenCalledExactlyOnceWith('turn', expect.any(AbortSignal), true)
  } finally {
    HTMLElement.prototype.scrollIntoView = original
  }
})

it('uses the streaming placeholder only once and cancels an earlier navigation', () => {
  conversation().setTurns([turn([message('a', 'hit'), message('b', 'hit old', { status: 'streaming' })])])
  useConversationStore.setState({ activeItemId: 'b', streamingMessage: 'hit live hit' })
  const revealTurn = vi.fn(async () => null)
  render(<Surface revealTurn={revealTurn} />)
  search('hit')
  expect(find().matches.map(m => m.message?.itemId)).toEqual(['a', 'b', 'b'])
  const first = revealTurn.mock.calls[0][1]
  act(() => find().goToNext())
  expect(first.aborted).toBe(true)
  expect(revealTurn).toHaveBeenLastCalledWith('turn', expect.any(AbortSignal), true)
  const second = revealTurn.mock.calls[1][1]
  act(() => find().searchNow())
  expect(second.aborted).toBe(false)
  search('old')
  expect(second.aborted).toBe(true)
  expect(find().totalMatches).toBe(0)
})

function hit(turnId: string, itemId: string, turnCursor = 'back:0') {
  return { turnId, itemId, turnCursor, snippet: 'hit hit', snippetMatchRange: { start: 4, end: 7 } }
}

it('pages persisted hits across a message, merges local hits and loads a gap only when selected', async () => {
  const server = createFakeHistoryServer(threadId, 12, t => [
    message(t.id + '-a', t.id === 'turn-1' ? 'hit hit' : t.id === 'turn-8' ? 'hit' : 'other')
  ])
  await openThreadHistory(server, threadId)
  const remote = hit('turn-1', 'turn-1-a')
  const searchPage = vi.fn(async params => params.cursor
    ? { data: [remote, hit('turn-8', 'turn-8-a')] }
    : { data: [remote], nextCursor: 'next' })
  installDesktopApiMock({ appServer: { sendRequest: vi.fn((method, params) =>
    method === 'thread/searchOccurrences' ? searchPage(params) : server.request(method, params)) } })
  const revealTurn = vi.fn(async () => null)
  render(<Surface revealTurn={revealTurn} />)
  search(' hit ')
  await waitFor(() => expect(find().totalMatches).toBe(3))
  expect(searchPage.mock.calls.map(([params]) => params.cursor)).toEqual([undefined, 'next'])
  expect(searchPage.mock.calls[0][0]).toEqual({ threadId, searchTerm: 'hit', limit: 100 })
  expect(find().matches.slice(0, 2).map(m => m.occurrence)).toEqual([0, 1])
  expect(activeFindMatch(find())?.message?.turnId).toBe('turn-8')
  expect(loadedTurnIds()).not.toContain('turn-1')
  act(() => find().goToPrevious())
  await waitFor(() => expect(revealTurn).toHaveBeenCalledWith('turn-1', expect.any(AbortSignal), true))
  expect(loadedTurnIds()).toContain('turn-1')
  const id = activeFindMatch(find())?.id
  act(() => find().searchNow())
  expect(activeFindMatch(find())?.id).toBe(id)
  expect(find().totalMatches).toBe(3)
})

it('hydrates omitted items only until the selected message is present', async () => {
  conversation().setTurns([{ ...turn([message('final', 'done')]), summary: { itemCount: 4 } }])
  const read = vi.fn(async (method, _params, _timeout, options) => {
    if (method === 'thread/searchOccurrences') return { data: [hit('turn', 'middle')] }
    const page = { data: [{ turnId: 'turn', item: message('middle', 'hit') }], nextCursor: 'more' }
    options.onResponse(page)
    return page
  })
  installDesktopApiMock({ appServer: { sendRequest: read } })
  const revealTurn = vi.fn(async () => null)
  render(<Surface revealTurn={revealTurn} />)
  search('hit')
  await waitFor(() => expect(revealTurn).toHaveBeenCalledWith('turn', expect.any(AbortSignal), true))
  expect(read.mock.calls.map(([method]) => method)).toEqual(['thread/searchOccurrences', 'thread/items/list'])
})

it('discards stale pages and leaves local results usable on retrieval failure', async () => {
  conversation().setTurns([{ ...turn([message('a', 'new')]), summary: { itemCount: 4 } }])
  const old = Promise.withResolvers<unknown>()
  const read = vi.fn().mockReturnValueOnce(old.promise).mockRejectedValueOnce(new Error('offline'))
  installDesktopApiMock({ appServer: { sendRequest: read } })
  render(<Surface />)
  search('old')
  search('new')
  await act(async () => old.resolve({ data: [hit('turn', 'missing')], nextCursor: 'more' }))
  expect(read).toHaveBeenCalledTimes(2)
  expect(find().matches.map(m => m.message?.itemId)).toEqual(['a'])
})

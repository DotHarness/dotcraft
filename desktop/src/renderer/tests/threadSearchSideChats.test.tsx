import { getRendererTestState } from './panelTestState'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { translate } from '../../shared/locales'
import { LocaleProvider } from '../contexts/LocaleContext'
import { ThreadSearch } from '../components/sidebar/ThreadSearch'
import { useSideChatStore } from '../stores/sideChatStore'
import { useThreadStore } from '../stores/threadStore'
import type { ThreadSummary } from '../types/thread'
import { installDesktopApiMock } from './desktopApiMock'

const parent = {
  id: 'thread-main',
  displayName: 'Fix the timeout',
  status: 'active',
  workspacePath: '/workspace',
  lastActiveAt: '2026-12-01T00:00:00.000Z'
} as ThreadSummary

const defaultSearch = async (method: string, _params?: { cursor?: string }): Promise<unknown> => method === 'thread/search'
  ? { data: [{ thread: { id: 'thread-side', displayName: null, attachedToThreadId: 'thread-main' }, snippet: 'Where is Retry called?' }] }
  : {}
const sendRequest = vi.fn(defaultSearch)

beforeEach(() => {
  sendRequest.mockReset().mockImplementation(defaultSearch)
  installDesktopApiMock({ settings: { get: async () => ({ locale: 'en' }) }, appServer: { sendRequest } })
  useThreadStore.getState().reset()
  useThreadStore.setState({ threadList: [parent] })
  useSideChatStore.setState({ chats: new Map(), attached: new Map(), focusRequest: null })
})

describe('chat search', () => {
  it('finds side chats by their messages and opens them beside their parent', async () => {
    const show = vi.spyOn(useSideChatStore.getState(), 'show').mockResolvedValue()
    render(<LocaleProvider><ThreadSearch workspaceName="workspace" /></LocaleProvider>)

    fireEvent.click(screen.getByRole('button', { name: translate('en', 'threadSearch.open') }))
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'retry called' } })
    fireEvent.click(await screen.findByRole('button', { name: /Side chat/ }))

    expect(sendRequest).toHaveBeenCalledWith('thread/search', expect.objectContaining({
      searchTerm: 'retry called',
      includeAttachedThreads: true
    }))
    expect(useThreadStore.getState().activeThreadId).toBe('thread-main')
    expect(getRendererTestState().activeMainView).toBe('conversation')
    expect(show).toHaveBeenCalledWith('thread-main', 'thread-side', translate('en', 'sideChat.tabTitle'))
  })

  it('shows a side chat match once its parent chat loads', async () => {
    useThreadStore.setState({ threadList: [] })
    render(<LocaleProvider><ThreadSearch workspaceName="workspace" /></LocaleProvider>)

    fireEvent.click(screen.getByRole('button', { name: translate('en', 'threadSearch.open') }))
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'retry called' } })
    await vi.waitFor(() => expect(sendRequest).toHaveBeenCalledWith('thread/search', expect.anything()))
    act(() => useThreadStore.setState({ threadList: [parent] }))

    expect(await screen.findByRole('button', { name: /Side chat/ })).toBeTruthy()
    expect(sendRequest).toHaveBeenCalledTimes(1)
  })

  it('keeps paging until it finds matches it can show', async () => {
    const elsewhere = Array.from({ length: 9 }, (_, index) => ({ thread: { id: `other-${index}`, attachedToThreadId: null }, snippet: '' }))
    sendRequest.mockImplementation(async (method: string, params?: { cursor?: string }) => method !== 'thread/search' ? {}
      : params?.cursor
        ? { data: [{ thread: { id: 'thread-side', displayName: null, attachedToThreadId: 'thread-main' }, snippet: '' }] }
        : { data: elsewhere, nextCursor: 'page-2' })
    render(<LocaleProvider><ThreadSearch workspaceName="workspace" /></LocaleProvider>)

    fireEvent.click(screen.getByRole('button', { name: translate('en', 'threadSearch.open') }))
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'retry called' } })

    expect(await screen.findByRole('button', { name: /Side chat/ })).toBeTruthy()
    expect(sendRequest).toHaveBeenCalledWith('thread/search', expect.objectContaining({ cursor: 'page-2' }))
  })
})

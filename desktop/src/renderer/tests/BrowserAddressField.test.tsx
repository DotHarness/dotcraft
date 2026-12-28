import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import type { BrowserViewerTab } from '../../shared/viewer/types'
import { BrowserAddressField } from '../components/detail/viewers/BrowserAddressField'
import { LocaleProvider } from '../contexts/LocaleContext'
import { installDesktopApiMock } from './desktopApiMock'

const page = { id: 'visit', url: 'https://docs.test/guide', title: 'Guide', visitedAt: 0, agent: false }
const tab = { id: 'other', kind: 'browser', currentUrl: 'https://docs.test/open', title: 'Open docs' } as BrowserViewerTab
const onNavigate = vi.fn()
const onSwitchTab = vi.fn()
const onDismiss = vi.fn()
const suggestHistory = vi.fn(async () => [page])
const removeHistory = vi.fn(async () => {})

beforeEach(() => {
  vi.clearAllMocks()
  installDesktopApiMock({
    settings: { get: async () => ({ locale: 'en' }) },
    workspace: { viewer: { browser: { suggestHistory, removeHistory } } }
  })
  render(<LocaleProvider><BrowserAddressField url="https://example.com/" otherTabs={() => [tab]} onNavigate={onNavigate}
    onSwitchTab={onSwitchTab} onDismiss={onDismiss} onOpenExternal={() => {}} /></LocaleProvider>)
})

async function type(value: string): Promise<HTMLElement> {
  const field = screen.getByRole('combobox')
  act(() => field.focus())
  fireEvent.change(field, { target: { value } })
  await waitFor(() => expect(screen.getByRole('option', { name: /Guide/ })).toBeTruthy())
  return field
}

it('opens what was typed on Enter until a suggestion is selected', async () => {
  const field = await type('docs')
  fireEvent.submit(field)
  expect(onNavigate).toHaveBeenLastCalledWith('docs')

  await type('docs')
  fireEvent.keyDown(field, { key: 'ArrowDown' })
  fireEvent.keyDown(field, { key: 'ArrowDown' })
  fireEvent.submit(field)
  expect(onNavigate).toHaveBeenLastCalledWith(page.url)
})

it('switches to an open tab instead of loading its address again', async () => {
  const field = await type('docs')
  fireEvent.keyDown(field, { key: 'ArrowDown' })
  fireEvent.submit(field)
  expect(onSwitchTab).toHaveBeenCalledWith('other')
  expect(onNavigate).not.toHaveBeenCalled()
})

it('leaves arrow and Escape keys to an active input method', async () => {
  const field = await type('docs')
  fireEvent.keyDown(field, { key: 'ArrowDown', isComposing: true })
  fireEvent.keyDown(field, { key: 'Escape', isComposing: true })
  expect(screen.getAllByRole('option').every(option => option.getAttribute('aria-selected') === 'false')).toBe(true)
})

it('closes the suggestions on the first Escape and returns to the page on the second', async () => {
  const field = await type('docs')
  fireEvent.keyDown(field, { key: 'Escape' })
  expect(screen.queryByRole('listbox')).toBeNull()
  expect(onDismiss).not.toHaveBeenCalled()
  fireEvent.keyDown(field, { key: 'Escape' })
  expect(onDismiss).toHaveBeenCalledOnce()
})

it('forgets a page without opening it', async () => {
  await type('docs')
  fireEvent.click(screen.getByRole('button', { name: 'Remove from history' }))
  expect(removeHistory).toHaveBeenCalledWith({ url: page.url })
  expect(screen.queryByRole('option', { name: /Guide/ })).toBeNull()
  expect(onNavigate).not.toHaveBeenCalled()
})

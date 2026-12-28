import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { DetailPanelLauncher } from '../components/detail/DetailPanelLauncher'
import { arrangeShortcuts, rearrangeShortcuts, useAddTabItems, type AddTabItem } from '../components/detail/addTabItems'
import { addressKind } from '../../shared/viewer/browserAddress'
import { LocaleProvider } from '../contexts/LocaleContext'

afterEach(cleanup)

function Launcher({ canOpenSideChat }: { canOpenSideChat: boolean }): JSX.Element {
  const items = useAddTabItems({
    canOpenWorkspaceTab: true,
    systemTabsAvailable: true,
    openSystemTabs: [],
    canOpenBoard: false,
    canOpenConductor: false,
    canOpenSideChat,
    remoteWorkspace: false
  })
  return <DetailPanelLauncher items={items} hasChangedFiles={false} visible={false} onAction={() => undefined} />
}

function renderLauncher(canOpenSideChat: boolean): void {
  render(<LocaleProvider loadSettings={false}>
    <Launcher canOpenSideChat={canOpenSideChat} />
  </LocaleProvider>)
}

it('offers Side chat only while one can be opened', () => {
  renderLauncher(false)
  expect(screen.queryByRole('button', { name: /Side chat/ })).toBeNull()
  cleanup()
  renderLauncher(true)
  expect((screen.getByRole('button', { name: /Side chat/ }) as HTMLButtonElement).disabled).toBe(false)
})

it('treats schemes and loopback hosts as addresses before file matches, and dotted names after them', () => {
  expect(addressKind('https://example.com')).toBe('strong')
  expect(addressKind('localhost:5173/app')).toBe('strong')
  expect(addressKind('example.com/docs')).toBe('weak')
  expect(addressKind('README.md')).toBe('weak')
  expect(addressKind('Program')).toBeNull()
  expect(addressKind('two words.com')).toBeNull()
})

const entry = (action: AddTabItem['action'], enabled = true): AddTabItem => ({ action, label: action, enabled })
const ALL = [entry('openFile'), entry('newSideChat'), entry('newBrowser'), entry('newChanges'), entry('newPlan'), entry('newTerminal')]
const NOW = 1_000_000_000_000
const actions = (items: AddTabItem[]): string[] => items.map((item) => item.action)

it('picks Side chat, Terminal, Files, then list order while nothing is pinned and no files changed', () => {
  const { tiles } = arrangeShortcuts(ALL, { pins: null, order: [], uses: [] }, { hasChangedFiles: false, now: NOW })
  expect(actions(tiles)).toEqual(['newSideChat', 'newTerminal', 'openFile', 'newBrowser'])
})

it('ranks entries opened in the last week first and ignores older uses', () => {
  const uses = [
    { action: 'newPlan' as const, at: NOW - 1000 },
    { action: 'newBrowser' as const, at: NOW - 8 * 24 * 60 * 60 * 1000 }
  ]
  const { tiles } = arrangeShortcuts(ALL, { pins: null, order: [], uses }, { hasChangedFiles: true, now: NOW })
  expect(actions(tiles)).toEqual(['newPlan', 'newSideChat', 'newChanges', 'newTerminal'])
})

it('shows exactly the available pins in the saved order once the user pins', () => {
  const shortcuts = { pins: ['newTerminal' as const, 'newBrowser' as const], order: ['newBrowser' as const, 'newTerminal' as const], uses: [] }
  const items = ALL.map((item) => item.action === 'newTerminal' ? entry('newTerminal', false) : item)
  const { tiles, ordered } = arrangeShortcuts(items, shortcuts, { hasChangedFiles: false, now: NOW })
  expect(actions(tiles)).toEqual(['newBrowser'])
  expect(actions(ordered).slice(0, 2)).toEqual(['newBrowser', 'newTerminal'])
})

it('turns the automatic picks into pins on the first toggle and keeps them through a reorder', () => {
  const arrangement = arrangeShortcuts(ALL, { pins: null, order: [], uses: [] }, { hasChangedFiles: false, now: NOW })
  const toggled = rearrangeShortcuts(arrangement, { toggle: 'openFile' })
  expect(toggled.pins).toEqual(['newSideChat', 'newTerminal', 'newBrowser'])
  const reordered = rearrangeShortcuts(arrangement, { order: ['newTerminal', 'newSideChat', 'openFile', 'newBrowser', 'newChanges', 'newPlan'] })
  expect(reordered.pins).toEqual(['newTerminal', 'newSideChat', 'openFile', 'newBrowser'])
})

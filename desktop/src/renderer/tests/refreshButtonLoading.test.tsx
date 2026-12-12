import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { LocaleProvider } from '../contexts/LocaleContext'
import { IconButton } from '../components/ui/IconButton'
import { SkillsView } from '../components/skills/SkillsView'
import { ChannelsView } from '../components/channels/ChannelsView'
import { AgentBuilderView } from '../components/agents/AgentBuilderView'
import { useConnectionStore } from '../stores/connectionStore'
import { usePluginStore } from '../stores/pluginStore'
import { useSkillsStore } from '../stores/skillsStore'
import { useSkillMarketStore } from '../stores/skillMarketStore'
import { installDesktopApiMock } from './desktopApiMock'

function deferred<T = void>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

function wrap(ui: JSX.Element): JSX.Element {
  return <LocaleProvider loadSettings={false}>{ui}</LocaleProvider>
}

describe('refresh button loading states', () => {
  const initialSkillsFetch = useSkillsStore.getState().fetchSkills
  const initialMarketSearch = useSkillMarketStore.getState().search
  const initialPluginRefresh = usePluginStore.getState().refreshMarketplace

  beforeEach(() => {
    installDesktopApiMock({})
    useConnectionStore.setState({
      status: 'connected',
      capabilities: { pluginManagement: true, pluginMarketplaces: true }
    })
  })

  afterEach(() => {
    useSkillsStore.setState({ fetchSkills: initialSkillsFetch, skills: [], loading: false, error: null })
    useSkillMarketStore.setState({ search: initialMarketSearch, results: [], loading: false, query: '', error: null })
    usePluginStore.setState({ refreshMarketplace: initialPluginRefresh, plugins: [], marketplaces: [], loading: false, error: null })
  })

  it('replaces the icon with an in-place spinner and disables IconButton while loading', () => {
    const onClick = vi.fn()
    const { rerender } = render(
      <IconButton
        label="Refresh"
        icon={<span data-testid="refresh-glyph" />}
        onClick={onClick}
      />
    )

    const button = screen.getByRole('button', { name: 'Refresh' })
    expect(button).not.toBeDisabled()
    expect(button.getAttribute('aria-busy')).toBeNull()
    expect(screen.getByTestId('refresh-glyph')).toBeInTheDocument()
    expect(button.querySelector('.dc-spinner')).toBeNull()

    rerender(
      <IconButton
        label="Refresh"
        icon={<span data-testid="refresh-glyph" />}
        loading
        onClick={onClick}
      />
    )

    expect(button).toBeDisabled()
    expect(button).toHaveAttribute('aria-busy', 'true')
    expect(button).toHaveAttribute('data-loading', 'true')
    expect(screen.queryByTestId('refresh-glyph')).toBeNull()
    expect(button.querySelector('.dc-spinner')).not.toBeNull()
  })

  it('shows a spinner and guards re-entry while refreshing Skills', async () => {
    const initial = vi.fn().mockResolvedValue(undefined)
    const pending = deferred<void>()
    let callCount = 0
    const fetchSkills = vi.fn(() => {
      callCount += 1
      return callCount === 1 ? initial() : pending.promise
    })
    useSkillsStore.setState({ fetchSkills })
    useSkillMarketStore.setState({ search: vi.fn().mockResolvedValue(undefined) })

    render(wrap(<SkillsView />))
    await waitFor(() => expect(fetchSkills).toHaveBeenCalledTimes(1))

    const button = screen.getByRole('button', { name: 'Refresh' })
    fireEvent.click(button)
    fireEvent.click(button)

    expect(fetchSkills).toHaveBeenCalledTimes(2)
    expect(button).toBeDisabled()
    expect(button.querySelector('.dc-spinner')).not.toBeNull()

    await act(async () => {
      pending.resolve()
      await pending.promise
    })

    expect(button).not.toBeDisabled()
    expect(button.querySelector('.dc-spinner')).toBeNull()
  })

  it('shows a spinner on the Channels toolbar refresh button while refreshing', async () => {
    const pending = deferred<Array<{ marketplace: string; message: string }>>()
    const refreshMarketplace = vi.fn(() => pending.promise)
    usePluginStore.setState({ refreshMarketplace, plugins: [], loading: false, error: null })
    installDesktopApiMock({
      appServer: {
        sendRequest: vi.fn().mockResolvedValue({ channels: [] })
      }
    })

    render(wrap(<ChannelsView active />))
    const button = screen.getByRole('button', { name: 'Refresh modules' })
    expect(button).not.toBeDisabled()

    fireEvent.click(button)
    expect(button).toBeDisabled()
    expect(button.querySelector('.dc-spinner')).not.toBeNull()

    await act(async () => {
      pending.resolve([])
      await pending.promise
    })

    await waitFor(() => {
      expect(button).not.toBeDisabled()
      expect(button.querySelector('.dc-spinner')).toBeNull()
    })
  })

  it('shows a spinner and guards re-entry while reloading Agent profiles', async () => {
    const pending = deferred<{ profiles: [] }>()
    let profileCalls = 0
    installDesktopApiMock({
      appServer: {
        sendRequest: vi.fn((method: string) => {
          if (method === 'agent/profiles/list') {
            profileCalls += 1
            return profileCalls === 1 ? Promise.resolve({ profiles: [] }) : pending.promise
          }
          return Promise.resolve({})
        })
      }
    })

    render(wrap(<AgentBuilderView />))
    await waitFor(() => expect(profileCalls).toBe(1))

    const button = screen.getByRole('button', { name: 'Refresh' })
    fireEvent.click(button)
    fireEvent.click(button)

    expect(profileCalls).toBe(2)
    expect(button).toBeDisabled()
    expect(button.querySelector('.dc-spinner')).not.toBeNull()

    await act(async () => {
      pending.resolve({ profiles: [] })
      await pending.promise
    })

    await waitFor(() => {
      expect(button).not.toBeDisabled()
      expect(button.querySelector('.dc-spinner')).toBeNull()
    })
  })
})

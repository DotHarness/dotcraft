import { render, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useSettingsWorkspaceConfigChangeEffects } from '../hooks/useSettingsWorkspaceConfigChangeEffects'
import { useConfigStore } from '../stores/configStore'
import type { ConfigChangedPayload } from '../utils/configChanged'

function HookHost(props: {
  change: ConfigChangedPayload | null
  changeSeq: number
  mcpEnabled?: boolean
  reloadMcpData?: () => Promise<void> | void
}): JSX.Element {
  useSettingsWorkspaceConfigChangeEffects({
    change: props.change,
    changeSeq: props.changeSeq,
    mcpEnabled: props.mcpEnabled ?? false,
    reloadMcpData: props.reloadMcpData ?? vi.fn()
  })

  return <div />
}

const refreshConfig = vi.fn()

beforeEach(() => {
  refreshConfig.mockReset()
  useConfigStore.setState({ refresh: refreshConfig })
})

describe('useSettingsWorkspaceConfigChangeEffects', () => {
  it('does not replay an already-seen event on initial mount', () => {
    render(
      <HookHost
        change={{
          source: 'config/value/write',
          regions: ['Dreams.Enabled'],
          changedAt: '2026-04-19T10:15:03Z'
        }}
        changeSeq={1}
      />
    )

    expect(refreshConfig).not.toHaveBeenCalled()
  })

  it('refreshes MCP data from incoming config events', async () => {
    const reloadMcpData = vi.fn()
    const { rerender } = render(
      <HookHost
        change={null}
        changeSeq={0}
        mcpEnabled={true}
        reloadMcpData={reloadMcpData}
      />
    )

    rerender(
      <HookHost
        change={{
          source: 'mcp/upsert',
          regions: ['mcp', 'channels'],
          changedAt: '2026-04-19T10:15:03Z'
        }}
        changeSeq={1}
        mcpEnabled={true}
        reloadMcpData={reloadMcpData}
      />
    )

    await waitFor(() => {
      expect(reloadMcpData).toHaveBeenCalledTimes(1)
    })
  })

  it('refreshes configuration from incoming subagent config events', async () => {
    const { rerender } = render(
      <HookHost
        change={null}
        changeSeq={0}
      />
    )

    rerender(
      <HookHost
        change={{
          source: 'config/reload',
          regions: ['subagent'],
          changedAt: '2026-04-21T10:15:03Z'
        }}
        changeSeq={1}
      />
    )

    await waitFor(() => {
      expect(refreshConfig).toHaveBeenCalledTimes(1)
    })
  })

  it('refreshes configuration when providers change', async () => {
    const { rerender } = render(<HookHost change={null} changeSeq={0} />)

    rerender(
      <HookHost
        change={{ source: 'config/batchWrite', regions: ['Providers', 'providers'], changedAt: '2026-04-19T10:15:03Z' }}
        changeSeq={1}
      />
    )

    await waitFor(() => {
      expect(refreshConfig).toHaveBeenCalledTimes(1)
    })
  })

  it('refreshes configuration on the memory domain tag', async () => {
    const { rerender } = render(<HookHost change={null} changeSeq={0} />)

    rerender(
      <HookHost
        change={{ source: 'memory/reset', regions: ['memory'], changedAt: '2026-04-19T10:15:03Z' }}
        changeSeq={1}
      />
    )

    await waitFor(() => {
      expect(refreshConfig).toHaveBeenCalledTimes(1)
    })
  })
})

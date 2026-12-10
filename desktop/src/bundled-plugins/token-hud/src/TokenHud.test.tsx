import type { DesktopPluginHost, DesktopPluginLinkedChat } from '@dotcraft/plugin'
import { act, fireEvent, render, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { resetFollowedUsageCacheForTest } from './followedUsage'
import { stringsFor } from './i18n'
import { initializeSettings } from './settings'
import { ThreadUsagePopover } from './ThreadUsagePopover'
import { TokenHud } from './TokenHud'
import { startUsageFeed } from './usage'

afterEach(() => {
  resetFollowedUsageCacheForTest()
})

function linkedChat(overrides: Partial<DesktopPluginLinkedChat> & Pick<DesktopPluginLinkedChat, 'threadId' | 'title'>): DesktopPluginLinkedChat {
  return {
    parentThreadId: 'conductor-1',
    projectId: 'proj-a',
    projectName: 'alpha',
    workspacePath: '/workspace/alpha',
    status: 'completed',
    ...overrides
  }
}

describe('thread usage popover', () => {
  it('sums turns of the same model into one row regardless of effort or speed', () => {
    const { container } = render(
      <ThreadUsagePopover
        usage={{
          threadId: 'thread-1',
          turns: 3,
          totalTokens: 300,
          costUsd: 0.3,
          groups: [
            { model: 'atlas-4', turns: 1, totalTokens: 100, costUsd: 0.1 },
            { model: 'boreal-mini', turns: 1, totalTokens: 60, costUsd: null },
            { model: 'atlas-4', turns: 1, totalTokens: 140, costUsd: 0.2 }
          ]
        }}
        strings={stringsFor('en')}
        formatTokens={(value) => String(value)}
        formatCost={(value) => `$${value.toFixed(2)}`}
        style={{}}
      />
    )

    const rows = Array.from(container.querySelectorAll('.token-hud-popover-rows li'))
    expect(rows.map((row) => row.querySelector('.token-hud-popover-label')?.textContent)).toEqual([
      'atlas-4',
      'boreal-mini'
    ])
    expect(rows[0].querySelector('.token-hud-popover-value')?.textContent).toBe('80% · 240 · $0.30')
    expect(rows[1].querySelector('.token-hud-popover-value')?.textContent).toBe('20% · 60')
  })

  it('sorts followed chats by tokens, caps to top 6 with overflow summary, and invokes click handlers', () => {
    const onOpenChat = vi.fn()
    const onOpenUsageSettings = vi.fn()
    const chats = Array.from({ length: 8 }, (_, index) => ({
      chat: linkedChat({
        threadId: `child-${index + 1}`,
        projectId: index % 2 === 0 ? 'proj-a' : 'proj-b',
        projectName: index % 2 === 0 ? 'alpha' : 'beta',
        title: `Chat ${index + 1}`,
        status: index === 2 ? 'running' : 'completed'
      }),
      totalTokens: (index + 1) * 100,
      turns: 2,
      costUsd: 0.1,
      state: 'ready' as const
    }))

    const { container } = render(
      <ThreadUsagePopover
        usage={{
          threadId: 'conductor-1',
          turns: 2,
          totalTokens: 400,
          costUsd: 0.4,
          groups: [{ model: 'atlas-4', turns: 2, totalTokens: 400, costUsd: 0.4 }]
        }}
        followed={{ items: chats, loading: false, failed: false }}
        strings={stringsFor('en')}
        formatTokens={(value) => String(value)}
        formatCost={(value) => `$${value.toFixed(2)}`}
        onOpenChat={onOpenChat}
        onOpenUsageSettings={onOpenUsageSettings}
        style={{}}
      />
    )

    const rows = Array.from(container.querySelectorAll('.token-hud-followed-row'))
    expect(rows).toHaveLength(6)
    expect(rows[0].querySelector('.token-hud-followed-title')?.textContent).toBe('Chat 8')
    expect(rows[0].querySelector('.token-hud-followed-project')?.textContent).toBe('beta')
    expect(rows[0].querySelector('.token-hud-followed-value')?.textContent).toBe('800 · 20%')

    const more = container.querySelector('.token-hud-followed-more')
    expect(more?.textContent).toContain('+2 more chats')
    expect(more?.textContent).toContain('300 · 8%')

    fireEvent.click(rows[0])
    expect(onOpenChat).toHaveBeenCalledWith('child-8')

    const link = container.querySelector('.token-hud-popover-link') as HTMLButtonElement
    fireEvent.click(link)
    expect(onOpenUsageSettings).toHaveBeenCalledOnce()
  })

  it('lazily loads followed chat usage on hover and renders fallback trigger on cold Conductor', async () => {
    const open = vi.fn()
    const request = vi.fn(async (_method: string, params: { threadId: string }) => {
      if (params.threadId === 'child-fast') {
        return { threadId: 'child-fast', turns: 4, totalTokens: 1_500_000, costUsd: 1.5, groups: [] }
      }
      return { threadId: params.threadId, turns: 0, totalTokens: 0, costUsd: null, groups: [] }
    })
    const chats = [
      linkedChat({ threadId: 'child-fast', title: 'Optimize search', status: 'running' })
    ]
    const host = {
      environment: { locale: 'en' },
      appServer: {
        request,
        onNotification: () => () => undefined
      },
      linkedChats: {
        list: () => chats,
        onChange: () => () => undefined,
        open
      },
      navigation: {
        openSettingsSection: vi.fn()
      },
      settings: {
        get: async () => ({ value: { visible: true }, personal: {}, workspace: {}, writableScopes: ['personal'] }),
        mutate: async () => ({ value: { visible: true }, personal: {}, workspace: {}, writableScopes: ['personal'] }),
        onChange: () => () => undefined
      }
    } as unknown as DesktopPluginHost

    await initializeSettings(host.settings)
    const stopFeed = startUsageFeed(host)
    try {
      const { container } = render(
        <TokenHud
          host={host}
          context={{
            workspacePath: '/workspace/conductor',
            threadId: 'conductor-1',
            mode: 'agent',
            busy: false,
            awaitingApproval: false,
            variant: 'default',
            minimalChrome: false,
            provider: null
          }}
        />
      )

      const trigger = container.querySelector('.token-hud') as HTMLDivElement
      expect(trigger).not.toBeNull()
      expect(trigger.textContent).toContain('1chats')
      expect(request).not.toHaveBeenCalledWith('usage/thread', expect.objectContaining({ threadId: 'child-fast' }))

      await act(async () => {
        fireEvent.mouseEnter(trigger)
      })

      await waitFor(() => {
        expect(document.body.querySelector('.token-hud-followed-title')?.textContent).toBe('Optimize search')
        expect(document.body.querySelector('.token-hud-followed-value')?.textContent).toBe('1.5M · 100%')
      })

      fireEvent.click(document.body.querySelector('.token-hud-followed-row')!)
      expect(open).toHaveBeenCalledWith('conductor-1', 'child-fast')
    } finally {
      stopFeed()
    }
  })
})

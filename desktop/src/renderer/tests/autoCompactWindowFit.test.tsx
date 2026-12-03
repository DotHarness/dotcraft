import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { ContextSection } from '../components/conversation/summary/ContextSection'
import { desktopSummaryServices, type SummaryServices } from '../components/conversation/summary/summaryServices'
import { resetView, setContextExpanded } from '../components/conversation/summary/view'
import { LocaleProvider } from '../contexts/LocaleContext'
import { installDesktopApiMock } from './desktopApiMock'

beforeEach(() => {
  installDesktopApiMock({})
  setContextExpanded(true)
})

afterEach(() => {
  cleanup()
  resetView()
})

it('judges size fit against usage beyond the current window', async () => {
  const services: SummaryServices = {
    ...desktopSummaryServices,
    appServer: {
      request: (async () => ({})) as SummaryServices['appServer']['request'],
      connectionKey: () => 'fit-fixture',
      onConnectionChange: () => () => {},
      onNotification: () => () => {}
    },
    context: {
      compact: async () => {},
      setWindow: async () => {},
      state: () => ({
        usage: {
          tokens: 360_000,
          contextWindow: 300_000,
          autoCompactThreshold: 287_000,
          warningThreshold: 267_000,
          errorThreshold: 277_000,
          percentLeft: 0,
          severity: 'error'
        },
        running: false,
        canCompact: true,
        window: { tokens: 300_000, autoTokens: 900_000 }
      }),
      onChange: () => () => {}
    }
  }
  render(<LocaleProvider loadSettings={false}>
    <ContextSection services={services} threadId="thread-fit" />
  </LocaleProvider>)

  fireEvent.click(await screen.findByRole('combobox', { name: 'Auto-compact at' }))

  const option = (tokens: number): Element => document.querySelector(`[role="option"][data-value="${tokens}"]`)!
  expect(option(400_000).getAttribute('aria-disabled')).toBe('true')
  expect(option(500_000).getAttribute('aria-disabled')).toBeNull()
})

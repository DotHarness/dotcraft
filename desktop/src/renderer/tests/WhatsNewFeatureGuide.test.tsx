import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { RELEASE_SPOTLIGHT, normalizeFeatureGuides, type FeatureGuidesSettings } from '../../shared/featureGuides'
import { WhatsNewFeatureGuide } from '../components/featureGuides/WhatsNewFeatureGuide'
import { LocaleProvider } from '../contexts/LocaleContext'
import { useFeatureGuideStore } from '../stores/featureGuideStore'
import { installDesktopApiMock } from './desktopApiMock'

const openExternal = vi.fn(async () => {})
Element.prototype.getAnimations ??= () => []

function setup(settings: FeatureGuidesSettings, initializedThisSession: boolean): void {
  installDesktopApiMock({
    initialLocale: 'en',
    settings: { set: vi.fn().mockResolvedValue({}) },
    updates: { getState: async () => ({ status: 'idle', currentVersion: RELEASE_SPOTLIGHT.version }) },
    shell: { openExternal }
  })
  useFeatureGuideStore.setState({ settings, initializedThisSession })
}

function renderGuide(): void {
  render(<LocaleProvider loadSettings={false}><WhatsNewFeatureGuide /></LocaleProvider>)
}

afterEach(() => {
  cleanup()
  useFeatureGuideStore.setState(useFeatureGuideStore.getInitialState())
  openExternal.mockClear()
})

it('introduces the release feature once to an installation that updated', async () => {
  setup(normalizeFeatureGuides({ initializedAt: 0 }), false)
  renderGuide()
  expect(await screen.findByRole('dialog')).toBeInTheDocument()

  fireEvent.click(screen.getByRole('button', { name: 'Release notes' }))
  expect(openExternal).toHaveBeenCalledWith(`https://github.com/DotHarness/dotcraft/releases/tag/v${RELEASE_SPOTLIGHT.version}`)
  expect(screen.getByRole('dialog')).toBeInTheDocument()

  await act(async () => fireEvent.keyDown(window, { key: 'Escape' }))
  expect(screen.queryByRole('dialog')).toBeNull()
  const settings = useFeatureGuideStore.getState().settings
  expect(settings?.releaseSpotlight).toBe(RELEASE_SPOTLIGHT.version)
  expect(settings?.guides[RELEASE_SPOTLIGHT.feature]?.settled).toBe(true)

  cleanup()
  renderGuide()
  await act(async () => {})
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('records the release a new installation started on instead of introducing it', async () => {
  setup(normalizeFeatureGuides({ initializedAt: 0 }), true)
  renderGuide()
  await waitFor(() => expect(useFeatureGuideStore.getState().settings?.initializedVersion).toBe(RELEASE_SPOTLIGHT.version))
  expect(screen.queryByRole('dialog')).toBeNull()
})

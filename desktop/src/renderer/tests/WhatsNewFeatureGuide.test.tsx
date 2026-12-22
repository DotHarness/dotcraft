import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { RELEASE_SPOTLIGHT, normalizeFeatureGuides, type FeatureGuidesSettings } from '../../shared/featureGuides'
import { WhatsNewFeatureGuide } from '../components/featureGuides/WhatsNewFeatureGuide'
import { LocaleProvider } from '../contexts/LocaleContext'
import { useFeatureGuideStore } from '../stores/featureGuideStore'
import { useUIStore } from '../stores/uiStore'
import { installDesktopApiMock } from './desktopApiMock'

const openExternal = vi.fn(async () => {})

function setup(
  settings: FeatureGuidesSettings,
  initializedThisSession: boolean,
  currentVersion: string = RELEASE_SPOTLIGHT.version
): { triggerMenu: () => void } {
  let onOpenWhatsNew: (() => void) | null = null
  installDesktopApiMock({
    initialLocale: 'en',
    settings: { set: vi.fn().mockResolvedValue({}) },
    updates: { getState: async () => ({ status: 'idle', currentVersion }) },
    window: {
      onOpenWhatsNew: (callback) => {
        onOpenWhatsNew = callback
        return () => { onOpenWhatsNew = null }
      }
    },
    shell: { openExternal }
  })
  useFeatureGuideStore.setState({ settings, initializedThisSession })
  return { triggerMenu: () => onOpenWhatsNew?.() }
}

function renderGuide(): void {
  render(<LocaleProvider loadSettings={false}><WhatsNewFeatureGuide revealed /></LocaleProvider>)
}

afterEach(() => {
  cleanup()
  useFeatureGuideStore.setState(useFeatureGuideStore.getInitialState())
  useUIStore.setState(useUIStore.getInitialState())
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

it('opens the memory journal in Settings from its action', async () => {
  setup(normalizeFeatureGuides({ initializedAt: 0 }), false)
  renderGuide()
  fireEvent.click(await screen.findByRole('button', { name: 'Try it out' }))
  expect(useFeatureGuideStore.getState().active).toBeNull()
  expect(useUIStore.getState()).toMatchObject({ settingsOpen: true, activeSettingsTab: 'personalization', memoryJournalOpen: true })
})

it('records the release a new installation started on instead of introducing it', async () => {
  setup(normalizeFeatureGuides({ initializedAt: 0 }), true)
  renderGuide()
  await waitFor(() => expect(useFeatureGuideStore.getState().settings?.initializedVersion).toBe(RELEASE_SPOTLIGHT.version))
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('opens on demand from the Help menu even when tips are off, using the running version for release notes', async () => {
  const { triggerMenu } = setup(normalizeFeatureGuides({ enabled: false, initializedAt: 0 }), false, '0.18.0')
  renderGuide()
  await act(async () => {})
  expect(screen.queryByRole('dialog')).toBeNull()

  await act(async () => triggerMenu())
  expect(screen.getByRole('dialog')).toBeInTheDocument()

  fireEvent.click(screen.getByRole('button', { name: 'Release notes' }))
  expect(openExternal).toHaveBeenCalledWith('https://github.com/DotHarness/dotcraft/releases/tag/v0.18.0')
  expect(useFeatureGuideStore.getState().settings?.releaseSpotlight).toBeUndefined()
})

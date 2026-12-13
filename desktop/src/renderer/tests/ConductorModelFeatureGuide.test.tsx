import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { normalizeFeatureGuides } from '../../shared/featureGuides'
import { createManualModelPreference } from '../../shared/modelPreference'
import { ModelPicker } from '../components/conversation/ModelPicker'
import { LocaleProvider } from '../contexts/LocaleContext'
import { useFeatureGuideStore } from '../stores/featureGuideStore'
import { useUIStore } from '../stores/uiStore'
import { installDesktopApiMock } from './desktopApiMock'

const getSettings = vi.fn()

beforeEach(() => {
  getSettings.mockResolvedValue({})
  installDesktopApiMock({ settings: { get: getSettings, set: vi.fn().mockResolvedValue(undefined) } })
  useFeatureGuideStore.setState({ settings: normalizeFeatureGuides({}), initializedThisSession: false })
})

afterEach(() => {
  cleanup()
  useFeatureGuideStore.setState(useFeatureGuideStore.getInitialState())
  useUIStore.setState(useUIStore.getInitialState())
})

function openPicker(): void {
  render(
    <LocaleProvider loadSettings={false}>
      <ModelPicker conductor modelName="main" modelOptions={['main', 'other']} triggerStyle={{}} onChange={() => {}} />
    </LocaleProvider>
  )
  fireEvent.click(screen.getByRole('button'))
}

it('takes the conductor picker to model settings and settles only its model guide', async () => {
  openPicker()
  fireEvent.click(await screen.findByRole('button', { name: 'Open settings' }))
  expect(useUIStore.getState()).toMatchObject({ settingsOpen: true, activeSettingsTab: 'llmService' })
  expect(useFeatureGuideStore.getState().settings?.guides).toEqual({ conductorModel: { shown: 1, settled: true } })
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('dismisses the guide with Escape while leaving the picker open', async () => {
  openPicker()
  await screen.findByRole('button', { name: 'Open settings' })
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(screen.getByRole('dialog', { name: 'Select model' })).toBeInTheDocument()
  expect(useFeatureGuideStore.getState().settings?.guides.conductorModel).toMatchObject({
    shown: 1, lastClosedAt: expect.any(Number)
  })
  expect(useFeatureGuideStore.getState().active).toBeNull()
})

it('skips the guide if a custom conductor model is already configured', async () => {
  getSettings.mockResolvedValue({
    conductorModel: { providerId: 'provider', preference: createManualModelPreference('other') }
  })
  openPicker()
  await waitFor(() => expect(useFeatureGuideStore.getState().settings?.guides.conductorModel).toEqual({ shown: 0, settled: true }))
  expect(useFeatureGuideStore.getState().active).toBeNull()
})

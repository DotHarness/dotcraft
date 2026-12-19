import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { normalizeFeatureGuides } from '../../shared/featureGuides'
import { createManualModelPreference } from '../../shared/modelPreference'
import type { OwnedThreadRecord } from '../../shared/ownedThreads'
import { openSpaceSettings } from '../components/conductor/spaceDialogs'
import { ModelPicker } from '../components/conversation/ModelPicker'
import { LocaleProvider } from '../contexts/LocaleContext'
import { useFeatureGuideStore } from '../stores/featureGuideStore'
import { useOwnedThreadsStore } from '../stores/ownedThreadsStore'
import { useThreadStore } from '../stores/threadStore'
import { useUIStore } from '../stores/uiStore'
import { installDesktopApiMock } from './desktopApiMock'

vi.mock('../components/conductor/spaceDialogs', () => ({ openSpaceSettings: vi.fn() }))

const customModel = { providerId: 'provider', preference: createManualModelPreference('other') }
const allProjects: OwnedThreadRecord = {
  pluginId: 'conductor', key: 'conductor', space: 'conductor', title: 'Conductor',
  threadId: 'all-projects', workspacePath: '/chats', fingerprint: ''
}
const space = {
  ...allProjects, key: 'space:release', title: 'Release', threadId: 'release',
  scope: { name: 'Release', projectIds: [], workerModel: customModel }
}

beforeEach(() => {
  installDesktopApiMock({})
  useOwnedThreadsStore.getState().setRecords([allProjects, space])
  useFeatureGuideStore.setState({ settings: normalizeFeatureGuides({}), initializedThisSession: false })
})

afterEach(() => {
  cleanup()
  vi.mocked(openSpaceSettings).mockClear()
  useOwnedThreadsStore.getState().setRecords([])
  useThreadStore.getState().reset()
  useFeatureGuideStore.setState(useFeatureGuideStore.getInitialState())
  useUIStore.setState(useUIStore.getInitialState())
})

function openPicker(record: OwnedThreadRecord): void {
  useThreadStore.getState().setActiveThreadId(record.threadId)
  render(
    <LocaleProvider loadSettings={false}>
      <ModelPicker conductor modelName="main" modelOptions={['main', 'other']} triggerStyle={{}} onChange={() => {}} />
    </LocaleProvider>
  )
  fireEvent.click(screen.getByRole('button'))
}

it.each([allProjects, space])('opens Space settings for $threadId and settles only the model guide', async (record) => {
  openPicker(record)
  fireEvent.click(await screen.findByRole('button', { name: 'Open settings' }))
  expect(openSpaceSettings).toHaveBeenCalledWith(record)
  expect(useUIStore.getState().settingsOpen).toBe(false)
  expect(useFeatureGuideStore.getState().settings?.guides).toEqual({ conductorModel: { shown: 1, settled: true } })
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('dismisses the guide with Escape while leaving the picker open', async () => {
  openPicker(space)
  await screen.findByRole('button', { name: 'Open settings' })
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(screen.getByRole('dialog', { name: 'Select model' })).toBeInTheDocument()
  expect(useFeatureGuideStore.getState().settings?.guides.conductorModel).toMatchObject({
    shown: 1, lastClosedAt: expect.any(Number)
  })
  expect(useFeatureGuideStore.getState().active).toBeNull()
})

it('skips the guide if a custom conductor model is already configured', async () => {
  useOwnedThreadsStore.getState().setRecords([
    allProjects, { ...space, scope: { ...space.scope, conductorModel: customModel } }
  ])
  openPicker(space)
  await waitFor(() => expect(useFeatureGuideStore.getState().settings?.guides.conductorModel).toEqual({ shown: 0, settled: true }))
  expect(useFeatureGuideStore.getState().active).toBeNull()
})

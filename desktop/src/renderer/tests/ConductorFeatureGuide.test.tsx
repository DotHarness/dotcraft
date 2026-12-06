import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { normalizeFeatureGuides } from '../../shared/featureGuides'
import type { OwnedThreadRecord } from '../../shared/ownedThreads'
import type { WorkspaceProjectSummary } from '../../shared/workspaceProjects'
import { ConductorFeatureGuide } from '../components/featureGuides/ConductorFeatureGuide'
import { LocaleProvider } from '../contexts/LocaleContext'
import { useConnectionStore } from '../stores/connectionStore'
import { useConversationStore } from '../stores/conversationStore'
import { useFeatureGuideStore } from '../stores/featureGuideStore'
import { useOwnedThreadsStore } from '../stores/ownedThreadsStore'
import { useWorkspaceProjectsStore } from '../stores/workspaceProjectsStore'
import { installDesktopApiMock } from './desktopApiMock'

const RECORD: OwnedThreadRecord = {
  pluginId: 'conductor', key: 'conductor', space: 'conductor', title: 'Conductor',
  threadId: 'conductor-thread', workspacePath: '/chats', fingerprint: ''
}

const ensureOwned = vi.fn(async () => RECORD)

function project(path: string): WorkspaceProjectSummary {
  return { kind: 'local', path, name: path, lastOpenedAt: new Date().toISOString() } as WorkspaceProjectSummary
}

function renderGuide(): void {
  render(<LocaleProvider loadSettings={false}><ConductorFeatureGuide anchorName="--conductor" /></LocaleProvider>)
}

async function switchProject(path: string): Promise<void> {
  await act(async () => useWorkspaceProjectsStore.setState({ foregroundWorkspacePath: path }))
}

beforeEach(() => {
  installDesktopApiMock({
    initialLocale: 'en',
    settings: { set: vi.fn().mockResolvedValue({}) },
    threadTasks: { ensureOwned },
    workspace: { switch: async () => {} }
  })
  useFeatureGuideStore.setState({ settings: normalizeFeatureGuides({}), initializedThisSession: false })
  useConnectionStore.setState({ status: 'connected' })
  useWorkspaceProjectsStore.setState({ foregroundWorkspacePath: '/a', projects: [project('/a'), project('/b'), project('/c')] })
})

afterEach(() => {
  cleanup()
  useFeatureGuideStore.setState(useFeatureGuideStore.getInitialState())
  useWorkspaceProjectsStore.getState().reset()
  useConversationStore.setState({ turnStatus: 'idle' })
  useOwnedThreadsStore.getState().setRecords([])
  ensureOwned.mockClear()
})

it('offers the conductor after a project switch, never at app start', async () => {
  renderGuide()
  expect(screen.queryByRole('dialog')).toBeNull()
  await switchProject('/b')
  expect(screen.getByRole('dialog')).toBeInTheDocument()
})

it('settles without showing once the conductor has been opened', async () => {
  useOwnedThreadsStore.getState().setRecords([RECORD])
  renderGuide()
  await switchProject('/b')
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(useFeatureGuideStore.getState().settings?.guides.conductor).toMatchObject({ settled: true })
})

it('opens the conductor from its action and settles the guide', async () => {
  renderGuide()
  await switchProject('/b')
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Meet the conductor' })))

  expect(ensureOwned).toHaveBeenCalledTimes(1)
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(useFeatureGuideStore.getState().settings?.guides.conductor).toMatchObject({ shown: 1, settled: true })
})

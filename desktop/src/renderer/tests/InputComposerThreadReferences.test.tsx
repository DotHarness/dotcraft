import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, onTestFinished, vi } from 'vitest'
import { InputComposer } from '../components/conversation/InputComposer'
import { LocaleProvider } from '../contexts/LocaleContext'
import { useConnectionStore } from '../stores/connectionStore'
import { registerThreadConnection, releaseThreadConnection } from '../stores/threadConnectionStore'
import { useThreadStore } from '../stores/threadStore'
import { useWorkspaceProjectsStore } from '../stores/workspaceProjectsStore'
import { installDesktopApiMock } from './desktopApiMock'
import { activateTestWorkspace, testWorkspaceScope } from './workspaceResourceFixtures'

it.each(['foreground', 'followed'])('keeps the device project on a reference from the %s composer', async (mode) => {
  const sendRequest = vi.fn().mockImplementation(async (method: string) => {
    if (method === 'thread/search') return { data: [] }
    if (method === 'turn/start') return { turn: { id: 'turn-1' } }
    return {}
  })
  installDesktopApiMock({
    appServer: { sendRequest },
    workspace: { searchFiles: async () => ({ files: [], indexStatus: 'ready' }) },
    voice: undefined
  })
  activateTestWorkspace()
  useConnectionStore.setState({ status: 'connected', capabilities: { dynamicToolRebind: true } })
  const { projectKey, connectionKey, connectionId } = testWorkspaceScope
  const remoteProjectId = 'remote:device:computer:project'
  const current = {
    id: 'release', displayName: 'Planning', status: 'active' as const, originChannel: 'dotcraft-desktop',
    createdAt: '2026-12-01T00:00:00Z', lastActiveAt: '2026-12-01T00:00:00Z'
  }
  const connected = { running: true, loaded: true, threadListLoaded: true, threadCount: 1, pinned: false }
  useWorkspaceProjectsStore.setState({
    foregroundProjectId: projectKey,
    foregroundWorkspacePath: projectKey,
    projects: [
      {
        ...connected, kind: 'local', state: 'foreground', path: projectKey, name: 'Workspace',
        projectId: projectKey, connectionKey, connectionId, threads: [current]
      },
      {
        ...connected, kind: 'remote', state: 'secondary', path: '/project', name: 'Project',
        projectId: remoteProjectId, connectionKey: remoteProjectId, connectionId: 'device-1',
        remote: { source: 'device', hostId: 'computer', remoteProjectId: 'project' },
        threads: [{ ...current, displayName: 'Release checklist' }]
      }
    ]
  })
  useThreadStore.getState().setThreadList([current], projectKey)
  useThreadStore.getState().setActiveThreadId(current.id)
  const submit = vi.fn()
  if (mode === 'followed') {
    registerThreadConnection('followed', {
      threadId: 'followed', workspaceKey: remoteProjectId, connectionKey: remoteProjectId, connectionId: 'device-1', capabilities: null
    })
    onTestFinished(() => releaseThreadConnection('followed'))
  }
  render(<LocaleProvider>
    {mode === 'followed'
      ? <InputComposer threadId="tab" sessionThreadId="followed" variant="sideChat" workspacePath="/project" remoteWorkspace submitOverride={submit} />
      : <InputComposer threadId={current.id} workspacePath={projectKey} />}
  </LocaleProvider>)

  const textbox = await screen.findByRole('textbox')
  act(() => textbox.focus())
  textbox.textContent = '@Release'
  window.getSelection()!.collapse(textbox.firstChild, textbox.textContent.length)
  fireEvent.input(textbox)
  fireEvent.click(await screen.findByRole('option', { name: /Release checklist/u }))
  fireEvent.keyDown(textbox, { key: 'Enter' })

  const input = expect.arrayContaining([
    expect.objectContaining({
      type: 'contextRef',
      context: expect.objectContaining({
        kind: 'threadReferences',
        text: expect.stringContaining(JSON.stringify([{ threadId: 'release', project: remoteProjectId }]))
      })
    }),
    { type: 'text', text: `[@Release checklist](thread://release?project=${encodeURIComponent(remoteProjectId)})` }
  ])
  if (mode === 'followed') {
    await waitFor(() => expect(submit).toHaveBeenCalledWith(expect.objectContaining({ inputParts: input })))
  } else {
    await waitFor(() => expect(sendRequest).toHaveBeenCalledWith('turn/start', expect.objectContaining({ threadId: current.id, input })))
  }
})

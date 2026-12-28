import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { LocaleProvider } from '../contexts/LocaleContext'
import { FileSearchPopover } from '../components/conversation/FileSearchPopover'
import { useLinkedChatsStore } from '../stores/linkedChatsStore'
import { registerThreadConnection, releaseThreadConnection } from '../stores/threadConnectionStore'
import { useThreadStore } from '../stores/threadStore'
import { useWorkspaceProjectsStore } from '../stores/workspaceProjectsStore'
import {
  collectThreadMentions,
  collectReachableProjects,
  searchThreadMentions,
  searchProjectMentions,
  threadMentionProjects
} from '../utils/composerMentions'
import { threadMentionKey } from '../utils/threadReferences'
import { normalizeThreadRuntime } from '../utils/threadRuntime'
import { setOwnedThreadIds } from '../../shared/ownedThreads'
import type { WorkspaceProjectSummary } from '../../shared/workspaceProjects'
import type { ThreadSummary } from '../types/thread'
import { installDesktopApiMock } from './desktopApiMock'

const makeThread = (id: string, displayName: string, extra: Partial<ThreadSummary> = {}): ThreadSummary => ({
  id,
  displayName,
  status: 'active',
  originChannel: 'dotcraft-desktop',
  createdAt: '2026-12-10T00:00:00Z',
  lastActiveAt: '2026-12-10T01:00:00Z',
  ...extra
})

const makeProject = (overrides: Partial<WorkspaceProjectSummary> & { path: string; name: string }): WorkspaceProjectSummary => ({
  kind: 'local',
  state: 'secondary',
  running: true,
  loaded: true,
  threadCount: 0,
  threads: [],
  pinned: false,
  ...overrides
})

afterEach(() => {
  setOwnedThreadIds([])
  useWorkspaceProjectsStore.getState().reset()
  useThreadStore.getState().reset()
  useLinkedChatsStore.setState({ byParent: {}, startsByThread: new Map() })
})

describe('composer mentions', () => {
  it('collects reachable local, chat, and connected remote projects while omitting disconnected remotes', () => {
    const projects: WorkspaceProjectSummary[] = [
      makeProject({ projectId: 'local:cold', path: '/repos/cold', name: 'ColdRepo', state: 'cold', running: false }),
      makeProject({ projectId: 'local:pin', path: '/repos/pin', name: 'PinnedRepo', pinned: true }),
      makeProject({ projectId: 'remote:ssh:ok', kind: 'remote', remote: { source: 'ssh' }, path: '/srv/ok', name: 'ConnectedRemote', running: true, state: 'secondary' }),
      makeProject({ projectId: 'remote:ssh:off', kind: 'remote', remote: { source: 'ssh' }, path: '/srv/off', name: 'OfflineRemote', running: false, state: 'cold' }),
      makeProject({ projectId: 'remote:servers:stack', kind: 'remote', remote: { source: 'servers' }, path: '/srv/stack', name: 'Stack' })
    ]
    const chat = makeProject({
      projectId: 'chat:default',
      kind: 'chat',
      path: '/workspaces/chats',
      name: '/workspaces/chats',
      running: true,
      state: 'foreground'
    })

    const reachable = collectReachableProjects(projects, chat, 'Chats')
    expect(reachable.map((p) => p.projectId)).toEqual(['local:pin', 'chat:default', 'remote:ssh:ok', 'local:cold'])
    expect(reachable.find((p) => p.projectId === 'chat:default')).toEqual(expect.objectContaining({
      name: 'Chats',
      detail: ''
    }))
    expect(searchProjectMentions(reachable, 'cold', []).map((p) => p.projectId)).toEqual(['local:cold'])
    expect(searchProjectMentions(reachable, '', ['local:pin']).map((p) => p.projectId)).not.toContain('local:pin')
  })

  it('aggregates cross-project chats, excludes archived/subagent/owned, sorts waiting > running > recent, and matches title or project', () => {
    setOwnedThreadIds(['owned_conductor'])
    const alpha = makeProject({
      projectId: 'proj:alpha',
      path: '/repos/alpha',
      name: 'Alpha',
      threads: [
        makeThread('t_idle', 'Refactor parser', { lastActiveAt: '2026-12-10T05:00:00Z' }),
        makeThread('t_running', 'Run suite', { lastActiveAt: '2026-12-10T02:00:00Z', runtime: { running: true, activeTurnId: 'turn', activeTurnStartedAt: null, busy: true, waitingOnApproval: false, waitingOnInput: false, waitingOnPlanConfirmation: false, maintenanceKind: null, hasBackgroundWork: false } }),
        makeThread('t_archived', 'Old work', { status: 'archived' }),
        makeThread('t_sub', 'Subagent task', { source: { kind: 'subagent' } })
      ]
    })
    const beta = makeProject({
      projectId: 'proj:beta',
      path: '/repos/beta',
      name: 'Beta',
      threads: [
        makeThread('t_waiting', 'Deploy prod', { lastActiveAt: '2026-12-10T01:00:00Z', runtime: { running: false, activeTurnId: 'turn', activeTurnStartedAt: null, busy: false, waitingOnApproval: true, waitingOnInput: false, waitingOnPlanConfirmation: false, maintenanceKind: null, hasBackgroundWork: false } })
      ]
    })
    const chat = makeProject({
      projectId: 'chat:default',
      kind: 'chat',
      path: '/workspaces/chats',
      name: '/workspaces/chats',
      threads: [
        makeThread('owned_conductor', 'Conductor'),
        makeThread('t_chat', 'Quick question', { lastActiveAt: '2026-12-10T03:00:00Z' })
      ]
    })

    const items = collectThreadMentions({
      projects: threadMentionProjects({
        projects: [alpha, beta], chat, sourceProjectId: 'chat:default', threadListProjectKey: null, threadList: []
      }),
      chatLabel: '对话',
      linkedChats: [
        {
          threadId: 't_followed_only',
          projectId: 'proj:gamma',
          projectName: 'Gamma',
          workspacePath: '/repos/gamma',
          title: 'Followed build',
          status: 'idle',
          createdAt: '2026-12-10T04:00:00Z'
        },
        {
          threadId: 't_chat_linked_only',
          projectId: 'chat:default',
          projectName: 'Chats',
          workspacePath: '/workspaces/chats',
          title: 'Followed chat',
          status: 'idle',
          createdAt: '2026-12-10T02:30:00Z'
        }
      ]
    })

    expect(items.map((item) => item.thread.id)).toEqual(['t_waiting', 't_running', 't_idle', 't_followed_only', 't_chat', 't_chat_linked_only'])
    expect(items.find((item) => item.thread.id === 't_chat')?.projectName).toBe('对话')
    expect(items.find((item) => item.thread.id === 't_chat_linked_only')?.projectName).toBe('对话')
    expect(searchThreadMentions(items, 'beta', []).map((item) => item.thread.id)).toEqual(['t_waiting'])
    expect(searchThreadMentions(items, 'parser', []).map((item) => item.thread.id)).toEqual(['t_idle'])
  })

  it('uses the live directory and appends only distinct eligible content matches from the source project', () => {
    const local = makeProject({ path: '/app', name: 'App', threads: [makeThread('stale', 'Login')] })
    const remote = makeProject({
      projectId: 'remote:device:work:api', kind: 'remote', remote: { source: 'device' }, path: '/api', name: 'API',
      threads: [makeThread('remote', 'Login prompt')]
    })
    const projects = threadMentionProjects({
      projects: [local, remote], chat: null, sourceProjectId: '/app', threadListProjectKey: '/app',
      threadList: [makeThread('local', 'Fix login'), makeThread('current', 'Login')]
    })
    const items = collectThreadMentions({ projects, chatLabel: 'Chats' })
    const excluded = ['current', 'mentioned'].map((id) => threadMentionKey('/app', id))
    const matches = searchThreadMentions(items, 'login', excluded, [], {
      projectId: '/app', projectName: 'App',
      threads: [
        makeThread('local', 'Fix login'), makeThread('remote', 'Session cookies'), makeThread('current', 'Login'),
        makeThread('mentioned', 'Retry'), makeThread('hidden', 'Private', { originChannel: 'dreams' })
      ]
    })
    expect(matches.map((item) => [item.projectId, item.thread.id])).toEqual([
      [remote.projectId, 'remote'], ['/app', 'local'], ['/app', 'remote']
    ])
  })

  it('keeps the owning project’s live status for content matches and uses runtime for unlisted chats', () => {
    const review = makeThread('review', 'Review')
    const waiting = normalizeThreadRuntime({ waitingOnApproval: true })
    const running = normalizeThreadRuntime({ running: true })
    useThreadStore.getState().setThreadList([{ ...review, runtime: waiting }], '/other')
    const live = useThreadStore.getState()
    const items = collectThreadMentions({
      projects: [
        { projectId: '/other', name: 'Other', threads: live.threadList },
        { projectId: '/app', name: 'App', threads: [{ ...review, runtime: running }] }
      ],
      chatLabel: 'Chats',
      threadListProjectKey: live.threadListProjectKey,
      waitingThreadIds: live.pendingApprovalThreadIds,
      runningTurnThreadIds: live.runningTurnThreadIds
    })

    const matches = searchThreadMentions(items, 'keyword', [], [], {
      projectId: '/app', projectName: 'App',
      threads: [review, makeThread('deploy', 'Deploy', { runtime: waiting })]
    })

    expect(matches.map(({ thread, status }) => [thread.id, status])).toEqual([
      ['review', 'running'], ['deploy', 'waiting']
    ])
  })

  it('applies a retained turn only to its linked chat, not a same-ID foreground chat', () => {
    const review = makeThread('review', 'Review')
    useThreadStore.getState().setThreadList([review], '/other')
    registerThreadConnection(review.id, {
      threadId: review.id, workspaceKey: '/app', connectionKey: '/app', connectionId: 'app-1', capabilities: null
    })
    onTestFinished(() => releaseThreadConnection(review.id))
    useThreadStore.getState().markTurnStarted(review.id)
    const live = useThreadStore.getState()
    const items = collectThreadMentions({
      projects: [{ projectId: '/other', name: 'Other', threads: live.threadList }],
      chatLabel: 'Chats',
      threadListProjectKey: live.threadListProjectKey,
      runningTurnThreadIds: live.runningTurnThreadIds,
      linkedChats: [{
        threadId: review.id, projectId: '/app', projectName: 'App', workspacePath: '/app',
        title: 'Followed review', status: 'idle', createdAt: review.createdAt
      }]
    })
    expect(items.map(({ projectId, status }) => [projectId, status])).toEqual([
      ['/app', 'running'], ['/other', undefined]
    ])
  })

  it('puts the projects and chats of a space first, before and after typing', () => {
    const projects = Array.from({ length: 10 }, (_, index) => makeProject({
      projectId: `proj:${index}`, path: `/repos/app-${index}`, name: `App ${index}`, pinned: index < 9,
      threads: [makeThread(`t_${index}`, `Task ${index}`, { lastActiveAt: `2026-12-10T0${9 - index}:00:00Z` })]
    }))
    const reachable = collectReachableProjects(projects, null, 'Chats')
    const threads = collectThreadMentions({
      projects: threadMentionProjects({ projects, chat: null, sourceProjectId: 'proj:1', threadListProjectKey: null, threadList: [] }),
      chatLabel: 'Chats'
    })
    for (const query of ['', 'app']) {
      expect(searchProjectMentions(reachable, query, [], ['proj:9']).map((item) => item.projectId).slice(0, 2)).toEqual(['proj:9', 'proj:0'])
      expect(searchThreadMentions(threads, query, [], ['proj:9'])[0]?.thread.id).toBe('t_9')
    }
  })
})

describe('FileSearchPopover in Conductor mode', () => {
  it('never searches files or foreground thread content, shows grouped projects and chats on empty query, and passes projectId on select', async () => {
    const searchFiles = vi.fn(async () => ({ files: [], indexStatus: 'ready' }))
    const sendRequest = vi.fn(async () => ({ data: [] }))
    installDesktopApiMock({
      settings: { get: async () => ({ locale: 'en' }) },
      workspace: { searchFiles },
      appServer: { sendRequest }
    })

    useWorkspaceProjectsStore.getState().setPayload({
      foregroundWorkspacePath: '/chats',
      secondaryLimit: 8,
      projects: [
        makeProject({
          projectId: 'proj:acme',
          path: '/repos/acme',
          name: 'Acme',
          pinned: true,
          threads: [makeThread('t_1', 'Fix composer mentions', { lastActiveAt: '2026-12-10T06:00:00Z' })]
        })
      ],
      chat: makeProject({
        projectId: 'chat:default',
        kind: 'chat',
        path: '/workspaces/chats',
        name: '/workspaces/chats'
      })
    })

    const onSelectFile = vi.fn()
    const onSelectProject = vi.fn()
    const onSelectThread = vi.fn()

    render(
      <LocaleProvider>
        <FileSearchPopover
          query=""
          visible
          workspacePath="/chats"
          disableFileMentions
          onSelect={onSelectFile}
          onComplete={vi.fn()}
          onDismiss={vi.fn()}
          projectMentions={{ excludedProjectIds: () => [], onSelect: onSelectProject }}
          threadMentions={{
            excludedThreadKeys: () => [threadMentionKey('chat:default', 'owned_conductor')],
            onSelect: onSelectThread,
            sourceProjectId: 'chat:default',
            parentThreadId: 'owned_conductor'
          }}
        />
      </LocaleProvider>
    )

    await screen.findByRole('option', { name: 'Chats' })
    expect(searchFiles).not.toHaveBeenCalled()
    expect(sendRequest).not.toHaveBeenCalled()

    act(() => { fireEvent.keyDown(window, { key: 'Enter' }) })
    expect(onSelectProject).toHaveBeenCalledWith(expect.objectContaining({ projectId: 'proj:acme', name: 'Acme' }))

    fireEvent.click(screen.getByRole('option', { name: 'Chats' }))
    expect(onSelectProject).toHaveBeenCalledWith(expect.objectContaining({ projectId: 'chat:default', name: 'Chats' }))

    fireEvent.click(screen.getByRole('option', { name: /Fix composer mentions/ }))
    expect(onSelectThread).toHaveBeenCalledWith(
      expect.objectContaining({ id: 't_1' }),
      'proj:acme'
    )
    expect(onSelectFile).not.toHaveBeenCalled()
  })
})

import { setImmediate as settle } from 'node:timers/promises'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DESKTOP_CONVERSATION_TOOL_NAMESPACE,
  DESKTOP_THREAD_TOOL_NAMESPACE,
  handleDesktopRuntimeThreadToolCall,
  threadTaskConnection,
  type AppServerRequestClient,
  type DesktopAppServerRequestOptions
} from '../desktopRuntimeThreadTools'
import { setConductorSpaceSource } from '../threadTasks/conductorSpaces'
import { DesktopLinkedChats } from '../threadTasks/linkedChats'
import { setDesktopLinkedChatsSource } from '../threadTasks/linkedChatsContext'
import { DesktopThreadTasks } from '../threadTasks/threadTaskService'
import { ThreadTaskStore } from '../threadTasks/threadTaskStore'
import type { ThreadProjectLocation } from '../threadTasks/threadProjects'
import { setOwnedThreadIds } from '../../shared/ownedThreads'

const chats = { id: 'chats', name: 'Chats', path: '/workspace/chats', running: true }
const library = { id: 'library', name: 'Library', path: '/projects/library', running: false }
const parent = { threadId: 'parent', projectId: chats.id, workspacePath: chats.path }
const child = {
  threadId: 'child', projectId: library.id, workspacePath: library.path, projectName: library.name, title: 'Test library'
}

function fixture() {
  const source = vi.fn(async (_method: string, _params?: unknown): Promise<unknown> => {
    throw new Error('Expected a request on the target project')
  })
  const target = vi.fn(async (method: string, _params?: unknown): Promise<unknown> => {
    switch (method) {
      case 'thread/start':
      case 'worktree/createAndStart': return { thread: { id: child.threadId, displayName: child.title } }
      case 'thread/read': return { thread: { id: child.threadId, status: 'active', runtime: { activeTurnId: 'turn-1' } } }
      case 'thread/list': return { data: [{ id: child.threadId }], nextCursor: 'next', totalMatched: 2 }
      case 'thread/searchOccurrences': return { data: [{ occurrence: 'library' }] }
      case 'turn/start': return { turn: { id: 'turn-1' } }
      case 'turn/startOrEnqueue': return { queuedInput: { id: 'queued-1' } }
      case 'turn/interrupt': return {}
      default: throw new Error(`Unexpected request: ${method}`)
    }
  })
  const sourceClient = { sendRequest: source } as AppServerRequestClient
  const targetClient = { sendRequest: target } as AppServerRequestClient
  const connect = vi.fn(async (_project: ThreadProjectLocation) => threadTaskConnection(targetClient, library.path, {
    project: library, projectWorkspaceFor: () => ({ cwd: '/projects/library/src', runtimeWorkspaceRoots: ['/projects/library/src'] })
  }))
  const list = vi.fn(async () => [chats, library])
  const links = new DesktopLinkedChats(null)
  const tasks = new DesktopThreadTasks({ linkedChats: links, store: new ThreadTaskStore(null), getNewTaskPrompt: () => 'ask' })
  const options: DesktopAppServerRequestOptions = {
    project: chats, projects: { list, connect }, tasks
  }
  const call = (tool: string, args: Record<string, unknown>, overrides: DesktopAppServerRequestOptions = {}) =>
    handleDesktopRuntimeThreadToolCall(sourceClient, {
      namespace: tool === 'CreateThread' ? DESKTOP_CONVERSATION_TOOL_NAMESPACE : DESKTOP_THREAD_TOOL_NAMESPACE,
      threadId: parent.threadId,
      turnId: 'parent-turn',
      tool,
      arguments: args
    }, chats.path, { ...options, ...overrides })
  const composerTurn = () => tasks.handleNotification('turn/started', {
    turn: { id: 'parent-turn', threadId: parent.threadId, originChannel: 'dotcraft-desktop',
      items: [{ type: 'userMessage', payload: { text: 'Start a chat' } }] }
  })
  return { call, composerTurn, connect, list, source, sourceClient, target, links, tasks, options }
}

describe('cross-project Desktop thread tools', () => {
  it('lists reachable projects without opening them and restricts remote callers to their own project', async () => {
    const { call, list, connect } = fixture()
    expect(await call('ListProjects', {})).toMatchObject({ structuredContent: { projects: [chats, library] } })
    expect(await call('ListProjects', {}, { project: library, remote: true })).toMatchObject({
      structuredContent: { projects: [library] }
    })
    expect(await call('CreateThread', { initiation: 'userAsked', title: child.title, prompt: 'Run tests', project: library.id },
      { remote: true })).toMatchObject({ errorCode: 'TargetUnsupported' })
    expect(list).toHaveBeenCalledTimes(1)
    expect(connect).not.toHaveBeenCalled()
  })

  it('reaches a connected remote project like a local one and refuses one that is not connected', async () => {
    const { call, connect, list, target } = fixture()
    const remote = { id: 'remote:device:studio:app', name: 'App', path: 'C:/work/app', running: true, machine: 'Studio PC' }
    list.mockResolvedValue([chats, library, remote])
    connect.mockImplementationOnce(async () => threadTaskConnection({ sendRequest: target } as AppServerRequestClient, remote.path,
      { project: remote, remote: true }))
    expect(await call('CreateThread', { initiation: 'userAsked', title: child.title, prompt: 'Run tests', project: remote.id }))
      .toMatchObject({ success: true, structuredContent: { thread: { id: child.threadId, workspacePath: remote.path, projectId: remote.id } } })
    expect(connect).toHaveBeenLastCalledWith(remote)

    const updateSettings = vi.fn(async () => {})
    connect.mockImplementationOnce(async () => threadTaskConnection({ sendRequest: target } as AppServerRequestClient, remote.path,
      { project: remote, remote: true }))
    expect(await call('SetThreadPinned', { threadId: child.threadId, project: remote.id, pinned: true },
      { settingsHost: { getSettings: () => ({}), updateSettings } as never })).toMatchObject({ success: true })
    expect(updateSettings).toHaveBeenCalledWith({ pinnedThreadIdsByWorkspace: { [remote.id]: [child.threadId] } })

    const disconnected = vi.fn((id: string) => id === 'remote:ssh:build:api' ? 'API' : undefined)
    const projects = { list, connect, disconnected }
    expect(await call('ListThreads', { project: 'remote:ssh:build:api' }, { projects })).toMatchObject({
      errorCode: 'ProjectUnavailable', errorMessage: expect.stringContaining('"API"')
    })
    expect(await call('ListThreads', { project: 'remote:ssh:build:gone' }, { projects })).toMatchObject({ errorCode: 'ProjectNotFound' })
  })

  it('creates, lists, and finds linked children across projects, asking the caller only for its own Turn', async () => {
    const { call, connect, source, target } = fixture()
    source.mockImplementation(async (method: string) => {
      if (method !== 'thread/turns/list') throw new Error(`Unexpected source request: ${method}`)
      return { data: [{ id: 'parent-turn', rootThreadId: parent.threadId, rootTurnId: 'parent-turn' }] }
    })
    expect(await call('CreateThread', { initiation: 'userAsked', title: child.title, prompt: 'Run tests', project: library.id }))
      .toMatchObject({ success: true, structuredContent: { thread: { id: child.threadId, workspacePath: library.path } } })
    expect(connect).toHaveBeenCalledWith(library)
    expect(target.mock.calls.map(([method, params]) => [method, params])).toEqual([
      ['thread/start', expect.objectContaining({
        identity: expect.objectContaining({ workspacePath: library.path }), cwd: '/projects/library/src', spawnedFromThreadId: parent.threadId
      })],
      ['turn/start', expect.objectContaining({
        threadId: child.threadId, turnTrigger: 'agentCreateThread', parentThreadId: parent.threadId, parentTurnId: 'parent-turn',
        rootThreadId: parent.threadId, rootTurnId: 'parent-turn'
      })]
    ])

    expect(await call('ListThreads', { project: 'ignored', linked: true })).toMatchObject({
      structuredContent: { threads: [{ id: child.threadId, project: library.id, workspacePath: library.path }] }
    })
    expect(await call('SearchThreadMessages', { threadId: child.threadId, searchTerm: 'library' })).toMatchObject({
      structuredContent: { data: [{ occurrence: 'library' }] }
    })
    expect(target).toHaveBeenLastCalledWith('thread/searchOccurrences', { threadId: child.threadId, searchTerm: 'library', limit: 20 })
    expect(source.mock.calls.map(([method, params]) => [method, params])).toEqual([['thread/turns/list', expect.objectContaining({ threadId: parent.threadId })]])
  })

  it('keeps the parent Turn bound across two ok reports and sends each message once', async () => {
    const { source, sourceClient, target, call, links } = fixture()
    const connection = threadTaskConnection(sourceClient, chats.path, { supportsDynamicToolRebind: true })
    source.mockImplementation(async method => {
      if (method === 'thread/turns/list') return { data: [{ id: 'parent-turn' }] }
      if (method === 'thread/read') return { thread: { status: 'active', runtime: { activeTurnId: 'parent-turn' } } }
      if (method === 'turn/notify') return { queued: true }
      if (method === 'thread/resume' || method === 'turn/start') return {}
      throw new Error(`Unexpected parent request: ${method}`)
    })
    setDesktopLinkedChatsSource(links)
    try {
      await connection.request('turn/start', { threadId: parent.threadId })
      links.connected({ ...parent, request: connection.request })
      expect(await call('CreateThread', { initiation: 'userAsked', project: library.id, title: child.title, prompt: 'First' }))
        .toMatchObject({ success: true })
      let turnId = 'turn-1'
      const peer = { ...child, request: target as AppServerRequestClient['sendRequest'] }
      target.mockImplementation(async method => {
        switch (method) {
          case 'thread/read': return { thread: { id: child.threadId, status: 'active', runtime: {} } }
          case 'terminal/list': return { terminals: [] }
          case 'thread/turns/list': return { data: [{ id: turnId, status: 'completed', items: [
            { id: 'answer', type: 'agentMessage', payload: { text: 'ok', phase: 'final_answer' } }
          ] }] }
          case 'thread/searchOccurrences': return { data: [] }
          case 'turn/startOrEnqueue': return { turn: { id: 'turn-2' } }
          default: throw new Error(`Unexpected child request: ${method}`)
        }
      })
      links.connected(peer)
      await settle()
      const reports = () => source.mock.calls.filter(([method]) => method === 'turn/notify')
        .map(([, params]) => params as { notificationId: string; refId: string; result: string })
      expect(reports()).toMatchObject([{ refId: child.threadId, result: 'ok' }])
      const resumes = source.mock.calls.filter(([method]) => method === 'thread/resume')
      expect(resumes[0][1]).toHaveProperty('dynamicTools')
      expect(resumes[1][1]).toMatchObject({ additionalContext: { 'desktop.linkedChats': expect.any(Object) } })
      expect(resumes[1][1]).not.toHaveProperty('dynamicTools')

      const ref = { threadId: child.threadId }
      expect(await call('SearchThreadMessages', { ...ref, searchTerm: 'Second' })).toMatchObject({ success: true, structuredContent: { data: [] } })
      expect(await call('ReadThread', ref)).toMatchObject({ success: true, structuredContent: { turns: [{ id: turnId }] } })
      expect(await call('SendMessageToThread', { ...ref, prompt: 'Second' })).toMatchObject({ success: true })
      turnId = 'turn-2'
      links.handleNotification(peer, 'thread/status/changed', { ...ref, runtime: { running: false } })
      await settle()
      const delivered = reports()
      expect(delivered).toMatchObject([{ result: 'ok' }, { result: 'ok' }])
      expect(delivered[1].notificationId).not.toBe(delivered[0].notificationId)
      const messages = target.mock.calls.filter(([method]) => method.startsWith('turn/'))
      expect(messages.map(([method, params]) => [method, params])).toMatchObject([
        ['turn/start', { parentTurnId: 'parent-turn', input: [expect.anything(), { text: 'First' }] }],
        ['turn/startOrEnqueue', { parentTurnId: 'parent-turn', input: [expect.anything(), { text: 'Second' }] }]
      ])
    } finally {
      setDesktopLinkedChatsSource(null)
    }
  })

  it('opens the project for an ordinary list and distinguishes unknown and unavailable projects', async () => {
    const { call, target, connect } = fixture()
    expect(await call('ListThreads', { project: library.id })).toMatchObject({ success: true,
      structuredContent: { nextCursor: 'next', totalMatched: 2 } })
    expect(target).toHaveBeenCalledWith('thread/list', expect.objectContaining({
      identity: expect.objectContaining({ workspacePath: library.path })
    }))
    expect(await call('ListThreads', { project: 'not-a-project' })).toMatchObject({ errorCode: 'ProjectNotFound' })
    connect.mockRejectedValueOnce(new Error('Startup failed'))
    expect(await call('ListThreads', { project: library.id })).toMatchObject({ errorCode: 'ProjectUnavailable' })
  })

  it('starts a requested chat in a clean worktree with the environment of the target project', async () => {
    const { call, connect, target, links } = fixture()
    const worktreeEnvironmentPathFor = vi.fn(async () => '/projects/library/.craft/environments/environment.json')
    connect.mockImplementation(async () => threadTaskConnection({ sendRequest: target } as AppServerRequestClient, library.path, {
      project: library, worktreeEnvironmentPathFor,
      projectWorkspaceFor: () => ({ cwd: '/projects/library/src', runtimeWorkspaceRoots: ['/projects/library/src'] })
    }))
    const args = { title: child.title, prompt: 'Fix the parser', project: library.id, worktree: true }

    expect(await call('CreateThread', { ...args, initiation: 'ownInitiative' })).toMatchObject({ errorCode: 'InvalidArguments' })
    expect(target).not.toHaveBeenCalled()

    expect(await call('CreateThread', { ...args, initiation: 'userAsked' })).toMatchObject({ success: true })
    expect(worktreeEnvironmentPathFor).toHaveBeenCalledWith('/projects/library/src')
    expect(target.mock.calls.map(([method]) => method)).toEqual(['worktree/createAndStart', 'turn/start'])
    expect(target.mock.calls[0][1]).toMatchObject({
      cwd: '/projects/library/src', copyDirtyChanges: false, spawnedFromThreadId: parent.threadId,
      environmentPath: '/projects/library/.craft/environments/environment.json'
    })
    expect(links.find(parent, child.threadId)).toBeDefined()

    target.mockClear()
    connect.mockImplementationOnce(async () => threadTaskConnection({ sendRequest: target } as AppServerRequestClient, library.path,
      { project: library, remote: true }))
    expect(await call('CreateThread', { ...args, initiation: 'userAsked' })).toMatchObject({ errorCode: 'TargetUnsupported' })
    expect(target).not.toHaveBeenCalled()
  })

  it('retains a proposal target until the user starts it, including worktree starts', async () => {
    const { call, composerTurn, tasks, sourceClient, options, connect, target, links } = fixture()
    composerTurn()
    expect(await call('CreateThread', { initiation: 'ownInitiative', title: child.title, prompt: 'Run tests', project: library.id }))
      .toMatchObject({ structuredContent: { task: { targetProjectId: library.id, targetWorkspacePath: library.path } } })
    expect(connect).not.toHaveBeenCalled()
    const task = tasks.snapshot(parent.threadId).tasks[0]
    const result = await tasks.startProposals(threadTaskConnection(sourceClient, chats.path, options), parent.threadId, [task.id],
      { workLocation: 'worktree' })
    expect(result).toMatchObject([{ ok: true, childThreadId: child.threadId }])
    const request = target.mock.calls.find(([method]) => method === 'worktree/createAndStart')
    expect(request?.[1]).toMatchObject({ cwd: '/projects/library/src', spawnedFromThreadId: parent.threadId })
    expect(request?.[1]).not.toHaveProperty('copyDirtyChanges')
    expect(links.find(parent, child.threadId)?.child).toMatchObject({ projectId: library.id, workspacePath: library.path })
  })

  it('keeps the target when an offer is accepted and briefs that same chat in a separate call', async () => {
    const { call, composerTurn, tasks, sourceClient, options, connect, target, links } = fixture()
    composerTurn()
    const offered = call('CreateThread', { initiation: 'offer', title: child.title, project: library.id })
    await vi.waitFor(() => expect(tasks.snapshot(parent.threadId).tasks[0]?.state).toBe('pending'))
    const { id } = tasks.snapshot(parent.threadId).tasks[0]
    expect(connect).not.toHaveBeenCalled()
    expect(await tasks.answerOffer(threadTaskConnection(sourceClient, chats.path, options), parent.threadId, id, { choice: 'newThread' }))
      .toEqual({ ok: true })
    expect(await offered).toMatchObject({ structuredContent: { outcome: 'accepted' } })
    expect(links.find(parent, child.threadId)?.child.projectId).toBe(library.id)
    expect(target.mock.calls.map(([method]) => method)).toEqual(['thread/start'])
    expect(await call('CreateThread', { proposalId: id, prompt: 'Run tests' })).toMatchObject({
      success: true, structuredContent: { thread: { id: child.threadId, workspacePath: library.path }, started: true }
    })
    expect(target.mock.calls.map(([method]) => method)).toEqual(['thread/start', 'turn/start'])
  })

  it('follows and unfollows an existing chat without changing its work', async () => {
    const { call, target, connect } = fixture()
    const args = { threadId: child.threadId, project: library.id }
    target.mockResolvedValueOnce({ thread: { displayName: child.title, status: 'active', runtime: {} } })
      .mockResolvedValueOnce({ data: [{ id: 'old-turn', status: 'completed' }] })

    expect(await call('FollowThread', args)).toMatchObject({ success: true })
    expect(await call('ListThreads', { linked: true })).toMatchObject({
      structuredContent: { threads: [{ id: child.threadId, project: library.id, startedHere: false, status: 'completed' }] }
    })
    expect(await call('StopThread', args)).toMatchObject({ errorCode: 'NotLinked' })

    const offline = { projects: { list: async () => [chats], connect } }
    expect(await call('UnfollowThread', args, offline)).toMatchObject({ structuredContent: { following: false, changed: true } })
    expect(await call('ListThreads', { linked: true })).toMatchObject({ structuredContent: { threads: [] } })
    expect(target.mock.calls.map(([method]) => method)).toEqual(['thread/read', 'thread/turns/list'])
    expect(connect).toHaveBeenCalledOnce()
  })

  it('unfollows a chat started here without contacting it', async () => {
    const { call, target, links } = fixture()
    links.link(parent, child)
    const args = { threadId: child.threadId, project: library.id }

    expect(await call('UnfollowThread', args)).toMatchObject({ structuredContent: { following: false, changed: true } })
    expect(await call('ListThreads', { linked: true })).toMatchObject({ structuredContent: { threads: [] } })
    expect(await call('StopThread', args)).toMatchObject({ errorCode: 'NotLinked' })
    expect(target).not.toHaveBeenCalled()
  })

  it('stops the active turn only in a linked chat, and makes no interrupt request for idle chats', async () => {
    const { call, target, connect, links } = fixture()
    expect(await call('StopThread', { threadId: child.threadId, project: library.id })).toMatchObject({ errorCode: 'NotLinked' })
    expect(await call('StopThread', { threadId: parent.threadId })).toMatchObject({ errorCode: 'NotLinked' })
    expect(connect).not.toHaveBeenCalled()
    links.link(parent, child)
    target.mockResolvedValueOnce({ thread: { id: child.threadId, runtime: { busy: false } } })
    expect(await call('StopThread', { threadId: child.threadId })).toMatchObject({
      success: true, structuredContent: { threadId: child.threadId, stopped: false }
    })
    expect(target.mock.calls.map(([method]) => method)).toEqual(['thread/read'])
    expect(await call('StopThread', { threadId: child.threadId })).toMatchObject({
      success: true, structuredContent: { threadId: child.threadId, stopped: true, workspacePath: library.path }
    })
    expect(target).toHaveBeenLastCalledWith('turn/interrupt', { threadId: child.threadId, turnId: 'turn-1' })
  })

  it('aggregates active chats across running projects with activeOnly without starting stopped projects', async () => {
    const appProject = { id: 'app', name: 'App', path: '/projects/app', running: true }
    const stoppedProject = { id: 'stopped', name: 'Stopped', path: '/projects/stopped', running: false }
    const appSend = vi.fn(async (method: string) => {
      if (method === 'thread/list') {
        return {
          data: [
            { id: 'app-idle', displayName: 'Done work', status: 'active', lastActiveAt: '2026-11-27T04:00:00Z', runtime: {} },
            { id: 'app-wait', displayName: 'Needs OK', status: 'active', lastActiveAt: '2026-11-27T02:00:00Z', runtime: { waitingOnApproval: true } },
            { id: 'app-run', displayName: 'Refactor', status: 'active', lastActiveAt: '2026-11-27T03:30:00Z', runtime: { running: true, activeTurnId: 't1' } }
          ]
        }
      }
      return {}
    })
    const chatsSend = vi.fn(async (method: string) => {
      if (method === 'thread/list') {
        return {
          data: [
            { id: parent.threadId, displayName: 'Oratorio', status: 'active', lastActiveAt: '2026-11-27T05:00:00Z', runtime: { running: true } },
            { id: 'chat-bg', displayName: 'Background check', status: 'active', lastActiveAt: '2026-11-27T03:00:00Z', runtime: { hasBackgroundWork: true } }
          ]
        }
      }
      return {}
    })
    const connect = vi.fn(async (project: ThreadProjectLocation) => ({
      workspacePath: project.path,
      project: { ...project, running: true },
      request: project.id === appProject.id ? appSend : chatsSend
    }))
    const links = new DesktopLinkedChats(null)
    links.follow(parent, { threadId: 'app-run', projectId: appProject.id, workspacePath: appProject.path, projectName: appProject.name, title: 'Refactor' })
    links.link(parent, { threadId: 'app-wait', projectId: appProject.id, workspacePath: appProject.path, projectName: appProject.name, title: 'Needs OK' })
    links.detach({ threadId: 'app-wait', projectId: appProject.id })
    const tasks = new DesktopThreadTasks({ linkedChats: links, store: new ThreadTaskStore(null), getNewTaskPrompt: () => 'ask' })
    const result = await handleDesktopRuntimeThreadToolCall(
      { sendRequest: chatsSend },
      { threadId: parent.threadId, namespace: DESKTOP_THREAD_TOOL_NAMESPACE, tool: 'ListThreads', arguments: { activeOnly: true } },
      chats.path,
      {
        project: chats,
        projects: { list: async () => [chats, appProject, stoppedProject], connect },
        tasks
      }
    )

    expect(result.success).toBe(true)
    expect(connect).toHaveBeenCalledTimes(1)
    expect(connect).toHaveBeenCalledWith(appProject)
    expect(result.structuredContent).toMatchObject({
      count: 3,
      totalMatched: 3,
      nextCursor: null,
      threads: [
        { id: 'app-wait', project: appProject.id, projectName: appProject.name, activeState: 'needsUser', waitingFor: 'approval', linked: false, stoppedFollowing: true },
        { id: 'app-run', project: appProject.id, projectName: appProject.name, activeState: 'working', linked: true, startedHere: false },
        { id: 'chat-bg', project: chats.id, projectName: chats.name, activeState: 'working', linked: false }
      ]
    })
  })

  it('filters linked chats with activeOnly and includes waitingFor metadata', async () => {
    const { call, links } = fixture()
    links.follow(parent, child, { id: 'done-1', status: 'completed' })
    const waitingChild = { ...child, threadId: 'waiting-child', title: 'Waiting task' }
    links.link(parent, waitingChild)
    const conn = { projectId: library.id, workspacePath: library.path, request: vi.fn(async (method: string) => method === 'thread/read' ? { thread: { status: 'active', runtime: { activeTurnId: 'turn-w', waitingOnApproval: true } } } : { data: [] }) }
    links.connected(conn)
    links.handleNotification(conn, 'thread/status/changed', {
      threadId: waitingChild.threadId,
      runtime: { activeTurnId: 'turn-w', waitingOnApproval: true }
    })
    const res = await call('ListThreads', { linked: true, activeOnly: true })
    expect(res).toMatchObject({
      success: true,
      structuredContent: {
        count: 1,
        threads: [{ id: 'waiting-child', status: 'waitingForInput', waitingFor: 'approval', startedHere: true }]
      }
    })
  })

  it('queues a follow-up to a busy linked chat and changes reasoning without taking over its binding', async () => {
    const { call, source, target, links } = fixture()
    links.link(parent, child)
    source.mockImplementation(async (method: string, params: { cursor?: string }) => {
      if (method !== 'thread/turns/list') throw new Error(`Unexpected source request: ${method}`)
      return params.cursor === 'older'
        ? { data: [{ id: 'parent-turn', rootThreadId: 'root-thread', rootTurnId: 'root-turn' }], nextCursor: null }
        : { data: [{ id: 'later-turn', rootThreadId: parent.threadId, rootTurnId: 'later-turn' }], nextCursor: 'older' }
    })
    expect(await call('SendMessageToThread', { threadId: child.threadId, prompt: 'Also cover the retry', reasoningEffort: 'high' }))
      .toMatchObject({ success: true, structuredContent: { queued: true, queuedInput: { id: 'queued-1' }, workspacePath: library.path } })
    expect(target.mock.calls).toEqual([
      ['turn/startOrEnqueue', {
        threadId: child.threadId,
        input: [expect.objectContaining({ type: 'contextRef' }), { type: 'text', text: 'Also cover the retry' }],
        turnTrigger: 'agentSendMessage',
        parentThreadId: parent.threadId,
        parentTurnId: 'parent-turn',
        rootThreadId: 'root-thread',
        rootTurnId: 'root-turn',
        reasoning: { enabled: true, effort: 'high' }
      }]
    ])
  })
})

describe('chats shared between conductors', () => {
  const launch = { threadId: 'launch', projectId: chats.id, workspacePath: chats.path }

  afterEach(() => {
    setConductorSpaceSource(null)
    setOwnedThreadIds([])
  })

  it('lets only one conductor follow a chat and says which one does', async () => {
    const conductors = new Map([[parent.threadId, 'Conductor'], [launch.threadId, 'Launch']])
    setConductorSpaceSource({
      findByThreadId: (threadId) => conductors.has(threadId) ? {
        pluginId: 'conductor', key: threadId, space: 'conductor', title: conductors.get(threadId)!, threadId, workspacePath: chats.path, fingerprint: ''
      } : undefined,
      updateScope: () => null
    })
    setOwnedThreadIds(conductors.keys())
    const { call, links, list, target } = fixture()
    list.mockResolvedValue([{ ...chats, running: false }, { ...library, running: true }])
    target.mockImplementation(async (method: string) => method === 'thread/list'
      ? { data: [child.threadId, launch.threadId].map((id) => ({ id, runtime: { running: true } })) }
      : { thread: { id: child.threadId, status: 'active', runtime: { activeTurnId: 'turn-1' } } })
    const follow = { threadId: child.threadId, project: library.id }

    links.follow({ ...parent, threadId: 'ordinary' }, child)
    links.follow(launch, child)
    expect(await call('ListThreads', { activeOnly: true })).toMatchObject({
      structuredContent: { count: 1, threads: [{ id: child.threadId, linked: false, followedBy: 'Launch' }] }
    })
    expect(await call('FollowThread', follow)).toMatchObject({ success: false, errorMessage: expect.stringContaining('"Launch"') })

    links.unlink(links.find(launch, child.threadId)!)
    expect(await call('FollowThread', follow)).toMatchObject({ success: true })
  })
})

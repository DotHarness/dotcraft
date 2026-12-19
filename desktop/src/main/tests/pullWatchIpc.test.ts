import { resolve } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DesktopApplicationServices } from '../desktopApplicationServices'
import { runGitCommand } from '../gitCommand'
import { registerPullWatchIpc } from '../pullWatch/pullWatchIpc'
import { threadProjectForEntry } from '../windows/windowThreadProjects'

const handlers = vi.hoisted(() => new Map<string, (event: unknown, params: unknown) => Promise<void>>())
vi.mock('electron', () => ({
  BrowserWindow: { fromWebContents: () => null },
  ipcMain: { handle: (name: string, handler: (event: unknown, params: unknown) => Promise<void>) => handlers.set(name, handler) }
}))
vi.mock('../desktopRuntimeThreadTools', () => ({ sendDesktopAppServerRequest: vi.fn() }))
vi.mock('../windows/windowThreadProjects', () => ({ threadProjectForEntry: vi.fn() }))
vi.mock('../gitCommand', () => ({ runGitCommand: vi.fn() }))

const workspacePath = resolve('project')
const primary = resolve('main')
const attached = resolve('attached')
const outside = resolve('outside')
const pull = { provider: 'github', host: 'github.com', path: 'owner/lib', kind: 'pull', number: 12 }
const threadId = 'thread-1'

function setup(remote = false) {
  const pullWatches = { enable: vi.fn(), disable: vi.fn() }
  const removedPulls = { remove: vi.fn(), restore: vi.fn() }
  const sendRequest = vi.fn().mockResolvedValue({
    thread: {
      displayName: 'Feature',
      gitInfo: { originUrl: 'git@github.com:owner/recorded.git', branch: 'feature' }
    }
  })
  const entry = {
    workspacePath, connected: true, kind: remote ? 'remote' : 'local',
    threads: [{ id: threadId, effectiveWorkspacePath: outside }], client: { sendRequest }
  }
  const runtime = { workspaceConnections: new Map([[workspacePath, entry]]) }
  vi.mocked(threadProjectForEntry).mockReturnValue({
    id: 'proj', name: 'Project', path: workspacePath, running: true,
    primaryFolder: primary, secondaryFolders: [attached]
  })
  registerPullWatchIpc({
    windows: new Map([[1, runtime]]), pullWatches, removedPulls, settings: { pullRequestAutoFix: { reach: 'fix' } }
  } as unknown as DesktopApplicationServices)
  const setEnabled = (params: Record<string, unknown>) =>
    handlers.get('pullWatches:set-enabled')!({}, { threadId, ...params })
  const setRemoved = (removed: boolean) =>
    handlers.get('forge:set-thread-pull-removed')!({}, { threadId, pull, removed })
  return { setEnabled, setRemoved, pullWatches, removedPulls, sendRequest }
}

describe('pull watch IPC', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(runGitCommand).mockImplementation(async (cwd, args) => {
      const repo = cwd === primary ? 'app' : cwd === attached ? 'lib' : 'outside'
      const stdout = args[0] === 'rev-parse' ? cwd + '\nfeature' : 'git@github.com:owner/' + repo + '.git'
      return { stdout, stderr: '', exitCode: 0 }
    })
  })

  it('uses the connected project and thread read, not a renderer-supplied checkout or cached thread path', async () => {
    const { setEnabled, pullWatches, sendRequest } = setup()
    await setEnabled({ enabled: true, pull: { ...pull, checkoutPath: outside }, workspacePath: outside, checkoutPath: outside })
    expect(sendRequest).toHaveBeenCalledWith('thread/read', { threadId })
    expect(pullWatches.enable).toHaveBeenCalledWith(expect.objectContaining({
      pull, reach: 'fix',
      chat: { threadId, projectId: 'proj', projectName: 'Project', workspacePath, checkoutPath: attached, title: 'Feature' }
    }))
    for (const path of ['owner/outside', 'owner/recorded']) {
      await expect(setEnabled({ enabled: true, pull: { ...pull, path }, checkoutPath: outside })).rejects.toThrow()
    }
    expect(vi.mocked(runGitCommand).mock.calls.map(([cwd]) => cwd)).not.toContain(outside)
    expect(pullWatches.enable).toHaveBeenCalledTimes(1)
  })

  it('uses only the recorded origin for a remote thread', async () => {
    const { setEnabled, pullWatches } = setup(true)
    await expect(setEnabled({ enabled: true, pull })).rejects.toThrow()
    const recorded = { ...pull, path: 'owner/recorded' }
    await setEnabled({ enabled: true, pull: recorded })
    expect(pullWatches.enable).toHaveBeenCalledWith(expect.objectContaining({
      pull: recorded, chat: expect.objectContaining({ remote: true })
    }))
    expect(runGitCommand).not.toHaveBeenCalled()
  })

  it('requires a specific pull to stop a watch without needing the checkout', async () => {
    const { setEnabled, pullWatches, sendRequest } = setup()
    await expect(setEnabled({ enabled: false })).rejects.toThrow()
    await expect(setEnabled({ enabled: false, pull: { ...pull, kind: 'issue' } })).rejects.toThrow()
    await setEnabled({ enabled: false, pull })
    expect(pullWatches.disable).toHaveBeenCalledExactlyOnceWith(threadId, pull)
    expect(sendRequest).not.toHaveBeenCalled()
  })

  it('stops the watch when a pull is removed from the chat and leaves it off when restored', async () => {
    const { setRemoved, pullWatches, removedPulls } = setup()
    await setRemoved(true)
    expect(removedPulls.remove).toHaveBeenCalledWith(threadId, pull)
    expect(pullWatches.disable).toHaveBeenCalledExactlyOnceWith(threadId, pull)
    await setRemoved(false)
    expect(removedPulls.restore).toHaveBeenCalledWith(threadId, pull)
    expect(pullWatches.enable).not.toHaveBeenCalled()
  })
})

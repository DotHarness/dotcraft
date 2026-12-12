import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getAppPath: () => path.join('C:', 'DotCraft')
  }
}))

vi.mock('fs', () => ({
  existsSync: vi.fn(),
  readFileSync: vi.fn(),
  promises: {
    readdir: vi.fn()
  }
}))

import { existsSync } from 'fs'
import { resolveBundledBrowserPluginRoot, resolveBrowserPluginRoot } from '../chromeSetup'

describe('browser plugin root resolution', () => {
  const mockExistsSync = existsSync as ReturnType<typeof vi.fn>

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('prefers an installed workspace browser plugin and falls back to the desktop-bundled root', () => {
    const workspace = path.join('C:', 'workspace')
    const installed = path.join(workspace, '.craft', 'plugins', 'browser')
    const bundled = resolveBundledBrowserPluginRoot()

    mockExistsSync.mockImplementation((candidate: string) => candidate === installed || candidate === bundled)
    expect(resolveBrowserPluginRoot(workspace)).toBe(installed)
    mockExistsSync.mockImplementation((candidate: string) => candidate === bundled)
    expect(resolveBrowserPluginRoot(workspace)).toBe(bundled)
  })
})

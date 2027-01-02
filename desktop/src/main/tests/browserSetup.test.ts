import { beforeEach, describe, expect, it, vi } from 'vitest'

const { defaultAppMock, execFileMock, probeMock } = vi.hoisted(() => ({
  defaultAppMock: vi.fn(),
  execFileMock: vi.fn(),
  probeMock: vi.fn()
}))

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => process.cwd(), getApplicationNameForProtocol: defaultAppMock }
}))

vi.mock('child_process', () => ({ execFile: execFileMock }))

vi.mock('../browserUseExtensionBackends', () => ({ probeExtensionBackends: probeMock }))

import {
  checkBrowserSetup,
  defaultBrowserFamily,
  installBrowserNativeHost,
  openBrowserWindow,
  parseBrowserOpenRequest,
  parseBrowserSetupRequest
} from '../chromeSetup'

type ScriptOutput = { stdout: Record<string, unknown>; exitCode?: number }
type ScriptHandler = (script: string, browser: string | undefined) => ScriptOutput

function scriptCalls(): Array<{ script: string; args: string[] }> {
  return execFileMock.mock.calls.map(([, args]) => {
    const [scriptPath, ...rest] = args as string[]
    return { script: scriptPath.split(/[\\/]/).at(-1)!, args: rest }
  })
}

function mockScripts(handler: ScriptHandler): void {
  execFileMock.mockImplementation((_command, args: string[], _options, callback) => {
    const [scriptPath, ...rest] = args
    const browserIndex = rest.indexOf('--browser')
    const { stdout, exitCode = 0 } = handler(scriptPath.split(/[\\/]/).at(-1)!, browserIndex >= 0 ? rest[browserIndex + 1] : undefined)
    callback(exitCode === 0 ? null : Object.assign(new Error(`exit ${exitCode}`), { code: exitCode }), JSON.stringify(stdout), '')
    return null
  })
}

function healthy(installed: string[]): ScriptHandler {
  return (script) => {
    if (script === 'installed-browsers.js') return { stdout: { ok: installed.length > 0, browsers: installed.map((family) => ({ family })) } }
    if (script === 'check-native-host-manifest.js') return { stdout: { ok: true, browsers: { chrome: { ok: true }, edge: { ok: true } } } }
    return { stdout: { ok: true, installed: true, processCount: 2 } }
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  probeMock.mockResolvedValue({ candidateCount: 2, families: ['edge'] })
})

describe('browser setup checks', () => {
  it('checks every installed browser with its own scripts and connected backend', async () => {
    mockScripts(healthy(['edge']))

    const result = await checkBrowserSetup(undefined)

    expect(Object.keys(result)).toEqual(['edge'])
    expect(result.edge).toMatchObject({
      installed: { ok: true, code: 'browserInstalled' },
      running: { ok: true, code: 'browserRunning', safeDetails: { processCount: 2 } },
      extension: { ok: true, code: 'extensionReady' },
      nativeHost: { ok: true, code: 'nativeHostReady' },
      backend: { ok: true, code: 'backendConnected', message: 'Microsoft Edge is connected.' }
    })
    const perBrowser = scriptCalls().filter((call) => call.script !== 'installed-browsers.js')
    expect(perBrowser.map((call) => call.script).sort()).toEqual(['check-extension-installed.js', 'check-native-host-manifest.js', 'chrome-is-running.js'])
    expect(perBrowser.every((call) => call.args.join(' ') === '--browser edge --json')).toBe(true)
  })

  it('reports a requested browser that is missing and not connected with browser-neutral codes', async () => {
    mockScripts(healthy(['edge']))

    const result = await checkBrowserSetup(undefined, 'chrome')

    expect(Object.keys(result)).toEqual(['chrome'])
    expect(result.chrome).toMatchObject({
      installed: { ok: false, code: 'browserMissing', action: 'installBrowser', message: 'Google Chrome was not found.' },
      backend: { ok: false, code: 'backendDisconnected', action: 'clickExtensionRefresh' }
    })
  })

  it('reads failing script results without forwarding paths', async () => {
    mockScripts((script) => {
      if (script === 'installed-browsers.js') return { stdout: { ok: true, browsers: [{ family: 'chrome' }] } }
      if (script === 'check-extension-installed.js') {
        return { exitCode: 1, stdout: { ok: false, installed: true, enabled: false, profileDir: 'C:\\secret\\Profile 1' } }
      }
      if (script === 'check-native-host-manifest.js') {
        return { exitCode: 1, stdout: { ok: false, browsers: { chrome: { ok: false, code: 'nativeHostNeedsRepair', registered: true, exists: true, hostExists: true, wrapperValid: false } } } }
      }
      return { exitCode: 1, stdout: { ok: false, processCount: 0 } }
    })

    const result = await checkBrowserSetup(undefined, 'chrome')

    expect(result.chrome).toMatchObject({
      running: { ok: false, code: 'browserNotRunning', action: 'openBrowser' },
      extension: { ok: false, code: 'extensionDisabled', action: 'openExtensions' },
      nativeHost: {
        ok: false,
        code: 'nativeHostNeedsRepair',
        action: 'repairNativeHost',
        safeDetails: { registered: true, exists: true, hostExists: true, wrapperValid: false }
      }
    })
    expect(JSON.stringify(result)).not.toContain('secret')
  })

  it('opens the store listing on install, the extensions page when requested, and installs the native host', async () => {
    mockScripts(() => ({ stdout: { ok: true } }))

    await openBrowserWindow(undefined, { browser: 'edge', page: 'install' })
    await openBrowserWindow(undefined, { browser: 'chrome', page: 'install' })
    await openBrowserWindow(undefined, { browser: 'edge', page: 'extensions' })
    await openBrowserWindow(undefined, { browser: 'chrome', page: 'extensions' })
    await openBrowserWindow(undefined, { browser: 'chrome', url: 'file:///C:/secret.txt' })
    await installBrowserNativeHost(undefined, { browser: 'edge' })

    expect(scriptCalls()).toEqual([
      { script: 'open-chrome-window.js', args: ['--browser', 'edge', '--json', 'https://microsoftedge.microsoft.com/addons/detail/njejhfhkjnepjkcimonbhfoknmgodhmd'] },
      { script: 'open-chrome-window.js', args: ['--browser', 'chrome', '--json', 'https://chromewebstore.google.com/detail/bkolplilialbkfeljjmlglnahabmhcge'] },
      { script: 'open-chrome-window.js', args: ['--browser', 'edge', '--json', 'edge://extensions/?id=njejhfhkjnepjkcimonbhfoknmgodhmd'] },
      { script: 'open-chrome-window.js', args: ['--browser', 'chrome', '--json', 'chrome://extensions/?id=bkolplilialbkfeljjmlglnahabmhcge'] },
      { script: 'open-chrome-window.js', args: ['--browser', 'chrome', '--json', 'about:blank'] },
      { script: 'installManifest.mjs', args: ['--browser', 'edge'] }
    ])
  })

  it.each([
    ['Microsoft Edge', 'edge'],
    ['Google Chrome.app', 'chrome'],
    ['google-chrome.desktop', 'chrome'],
    ['Firefox', null],
    ['', null]
  ])('reads the default browser from the application name %j', (name, family) => {
    defaultAppMock.mockReturnValue(name)
    expect(defaultBrowserFamily(undefined)).toBe(family)
  })

  it('rejects unknown browser families at the request boundary', () => {
    expect(parseBrowserSetupRequest(undefined)).toEqual({})
    expect(parseBrowserSetupRequest({ browser: 'edge' })).toEqual({ browser: 'edge' })
    expect(() => parseBrowserSetupRequest({ browser: 'firefox' })).toThrow('Unsupported browser: firefox')
    expect(() => parseBrowserSetupRequest('edge')).toThrow()
    expect(() => parseBrowserOpenRequest({ url: 'https://example.test/' })).toThrow('Unsupported browser')
  })
})

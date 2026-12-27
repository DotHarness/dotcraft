import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'

const browserScriptsRoot = path.resolve(process.cwd(), 'resources/plugins/dotcraft-bundled/plugins/browser/scripts')
const require = createRequire(import.meta.url)
const { setupContext } = require(path.join(browserScriptsRoot, 'browser-setup.js'))
const { checkNativeHostManifest } = require(path.join(browserScriptsRoot, 'check-native-host-manifest.js'))
// `import` goes through Vite, which cannot parse a hashbang line in a CRLF checkout.
const { installNativeHostManifest, shellWrapperContent, windowsWrapperContent } = require(path.join(browserScriptsRoot, 'installManifest.mjs'))

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) fs.rmSync(dir, { recursive: true, force: true })
  }
})

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dotcraft-native-host-test-'))
  tempDirs.push(dir)
  return dir
}

function windowsContext(dir: string, registry: Map<string, string>) {
  return setupContext({
    platform: 'win32',
    homeDir: dir,
    localAppData: path.join(dir, 'AppData', 'Local'),
    env: {},
    queryRegistry: (key: string) => registry.get(key) ?? null,
    writeRegistry: (key: string, value: string) => { registry.set(key, value) }
  })
}

describe('native host manifest install and check', () => {
  it('generates wrappers that run packaged Electron as Node', () => {
    expect(windowsWrapperContent('C:\\DotCraft.exe', 'D:\\chrome\\native-host.mjs')).toContain('set ELECTRON_RUN_AS_NODE=1')
    expect(windowsWrapperContent('C:\\DotCraft.exe', 'D:\\chrome\\native-host.mjs')).toContain('"C:\\DotCraft.exe" "D:\\chrome\\native-host.mjs"')
    expect(shellWrapperContent('/opt/DotCraft', '/opt/chrome/native-host.mjs')).toContain('ELECTRON_RUN_AS_NODE=1 exec "/opt/DotCraft" "/opt/chrome/native-host.mjs"')
  })

  it('registers one Windows manifest under both browser keys and keeps Edge working without the Chrome key', () => {
    const registry = new Map<string, string>()
    const context = windowsContext(makeTempDir(), registry)

    expect(installNativeHostManifest({ context })).toEqual({ ok: true, browsers: ['chrome', 'edge'] })

    const chromeKey = 'HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\com.dotcraft.chromeextension'
    const edgeKey = 'HKCU\\Software\\Microsoft\\Edge\\NativeMessagingHosts\\com.dotcraft.chromeextension'
    expect([...registry.keys()].sort()).toEqual([chromeKey, edgeKey].sort())
    expect(registry.get(chromeKey)).toBe(registry.get(edgeKey))
    expect(checkNativeHostManifest({ context })).toMatchObject({
      ok: true,
      browsers: { chrome: { ok: true, registered: true }, edge: { ok: true, registered: true } }
    })

    registry.delete(chromeKey)

    expect(checkNativeHostManifest({ families: ['edge'], context })).toMatchObject({ ok: true, code: 'nativeHostReady' })
    expect(checkNativeHostManifest({ context })).toMatchObject({
      ok: false,
      code: 'nativeHostMissing',
      browsers: { chrome: { ok: false, registered: false }, edge: { ok: true } }
    })
  })

  it('writes a manifest into each selected browser directory on Linux', () => {
    const home = makeTempDir()
    const context = setupContext({ platform: 'linux', homeDir: home, env: {} })

    installNativeHostManifest({ families: ['edge'], context })

    expect(checkNativeHostManifest({ families: ['edge'], context })).toMatchObject({ ok: true })
    expect(checkNativeHostManifest({ families: ['chrome'], context })).toMatchObject({ ok: false, code: 'nativeHostMissing' })

    installNativeHostManifest({ context })

    expect(checkNativeHostManifest({ context })).toMatchObject({ ok: true, browsers: { chrome: { ok: true }, edge: { ok: true } } })
  })

  it('reports a wrapper without ELECTRON_RUN_AS_NODE as needing repair without leaking paths', () => {
    const registry = new Map<string, string>()
    const dir = makeTempDir()
    const context = windowsContext(dir, registry)
    installNativeHostManifest({ families: ['edge'], context })
    const wrapper = path.join(dir, 'AppData', 'Local', 'DotCraft', 'chrome-extension', 'dotcraft-native-host.cmd')
    fs.writeFileSync(wrapper, `"${process.execPath}" "${path.join(browserScriptsRoot, 'native-host.mjs')}"\n`)

    const result = checkNativeHostManifest({ families: ['edge'], context })

    expect(result).toMatchObject({
      ok: false,
      code: 'nativeHostNeedsRepair',
      browsers: { edge: { exists: true, hostExists: true, wrapperValid: false, wrapperHasElectronRunAsNode: false } }
    })
    expect(JSON.stringify(result)).not.toContain(path.basename(dir))
  })

  it('reports a wrapper that starts another copy of the native host as needing repair', () => {
    const registry = new Map<string, string>()
    const dir = makeTempDir()
    const context = windowsContext(dir, registry)
    installNativeHostManifest({ families: ['edge'], context })
    const wrapper = path.join(dir, 'AppData', 'Local', 'DotCraft', 'chrome-extension', 'dotcraft-native-host.cmd')
    fs.writeFileSync(wrapper, `@echo off\r\nset ELECTRON_RUN_AS_NODE=1\r\n"${process.execPath}" "${path.join(dir, 'moved', 'native-host.mjs')}"\r\n`)

    expect(checkNativeHostManifest({ families: ['edge'], context })).toMatchObject({
      ok: false,
      code: 'nativeHostNeedsRepair',
      browsers: { edge: { hostExists: true, wrapperValid: false, wrapperPointsToNativeHost: false } }
    })
  })

  it('includes Chrome, Edge, and development origins and flags manifests missing a store origin', () => {
    const registry = new Map<string, string>()
    const dir = makeTempDir()
    const context = windowsContext(dir, registry)
    installNativeHostManifest({ families: ['chrome', 'edge'], context })

    const manifestPath = registry.get('HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\com.dotcraft.chromeextension')!
    const written = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as { allowed_origins: string[] }
    expect(written.allowed_origins).toEqual([
      'chrome-extension://bkolplilialbkfeljjmlglnahabmhcge/',
      'chrome-extension://njejhfhkjnepjkcimonbhfoknmgodhmd/',
      'chrome-extension://pekajfcokkicggfjmickmkngmmoojlda/'
    ])

    fs.writeFileSync(manifestPath, JSON.stringify({
      ...written,
      allowed_origins: [
        'chrome-extension://njejhfhkjnepjkcimonbhfoknmgodhmd/',
        'chrome-extension://pekajfcokkicggfjmickmkngmmoojlda/'
      ]
    }))

    expect(checkNativeHostManifest({ families: ['chrome'], context })).toMatchObject({
      ok: false,
      code: 'nativeHostNeedsRepair',
      browsers: { chrome: { exists: true, allowedOriginMatches: false } }
    })
  })
})

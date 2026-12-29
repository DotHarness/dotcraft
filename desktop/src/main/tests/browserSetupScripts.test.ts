import { afterEach, describe, expect, it } from 'vitest'
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const scriptsRoot = path.resolve(process.cwd(), 'resources/plugins/dotcraft-bundled/plugins/browser/scripts')
const extensionMetadata = JSON.parse(fs.readFileSync(path.join(scriptsRoot, 'extension-id.json'), 'utf8')) as {
  extensionId: string
  stores?: { chrome?: { extensionId?: string }; edge?: { extensionId?: string } }
}
const extensionId = extensionMetadata.extensionId
const chromeStoreExtensionId = extensionMetadata.stores!.chrome!.extensionId!
const edgeStoreExtensionId = extensionMetadata.stores!.edge!.extensionId!
const SCRIPT_TIMEOUT_MS = 20_000

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
})

function userDataDir(extensionSetting: Record<string, unknown> | null, id = extensionId): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dotcraft-browser-setup-'))
  tempDirs.push(root)
  fs.writeFileSync(path.join(root, 'Local State'), JSON.stringify({ profile: { last_used: 'Profile 2' } }))
  for (const profile of ['Default', 'Profile 2']) {
    fs.mkdirSync(path.join(root, profile))
    fs.writeFileSync(path.join(root, profile, 'Preferences'), '{}')
  }
  if (extensionSetting != null) {
    fs.writeFileSync(path.join(root, 'Profile 2', 'Secure Preferences'), JSON.stringify({
      extensions: { settings: { [id]: extensionSetting } }
    }))
  }
  return root
}

function runScript(script: string, args: string[], env: Record<string, string> = {}): Promise<{ status: number; result: Record<string, unknown> }> {
  return new Promise((resolve) => {
    const child = execFile(process.execPath, [path.join(scriptsRoot, script), ...args, '--json'], {
      encoding: 'utf8',
      env: { ...process.env, ...env }
    }, (_error, stdout) => resolve({ status: child.exitCode!, result: JSON.parse(stdout) }))
  })
}

describe('browser setup scripts', () => {
  it('checks store and development DotCraft extension ids in Chrome and Edge profiles', async () => {
    const [chromeStoreEnabled, storeEnabled, enabled, disabled, disabledByReason, missing] = await Promise.all([
      runScript('check-extension-installed.js', ['--browser', 'chrome'], { DOTCRAFT_CHROME_USER_DATA_DIR: userDataDir({ state: 1 }, chromeStoreExtensionId) }),
      runScript('check-extension-installed.js', ['--browser', 'edge'], { DOTCRAFT_EDGE_USER_DATA_DIR: userDataDir({ state: 1 }, edgeStoreExtensionId) }),
      runScript('check-extension-installed.js', ['--browser', 'edge'], { DOTCRAFT_EDGE_USER_DATA_DIR: userDataDir({ state: 1 }) }),
      runScript('check-extension-installed.js', ['--browser', 'edge'], { DOTCRAFT_EDGE_USER_DATA_DIR: userDataDir({ state: 0 }) }),
      runScript('check-extension-installed.js', ['--browser', 'edge'], { DOTCRAFT_EDGE_USER_DATA_DIR: userDataDir({ disable_reasons: [1] }) }),
      runScript('check-extension-installed.js', ['--browser', 'edge'], { DOTCRAFT_EDGE_USER_DATA_DIR: userDataDir(null) })
    ])

    expect(chromeStoreEnabled).toMatchObject({ status: 0, result: { ok: true, browser: 'chrome', installed: true, enabled: true, extensionId: chromeStoreExtensionId, profile: 'Profile 2' } })
    expect(storeEnabled).toMatchObject({ status: 0, result: { ok: true, browser: 'edge', installed: true, enabled: true, extensionId: edgeStoreExtensionId, profile: 'Profile 2' } })
    expect(enabled).toMatchObject({ status: 0, result: { ok: true, browser: 'edge', installed: true, enabled: true, extensionId, profile: 'Profile 2' } })
    expect(disabled).toMatchObject({ status: 1, result: { ok: false, installed: true, enabled: false } })
    expect(disabledByReason).toMatchObject({ status: 1, result: { ok: false, installed: true, enabled: false } })
    expect(missing).toMatchObject({ status: 2, result: { ok: false, installed: false } })
  }, SCRIPT_TIMEOUT_MS)

  it('opens only the selected browser\'s extension page in its last used profile', async () => {
    const env = { DOTCRAFT_EDGE_USER_DATA_DIR: userDataDir({ state: 1 }) }

    const [edgePage, chromePage] = await Promise.all([
      runScript('open-chrome-window.js', ['--browser', 'edge', '--dry-run', 'edge://extensions/?id=x'], env),
      runScript('open-chrome-window.js', ['--browser', 'edge', '--dry-run', 'chrome://extensions'], env)
    ])

    expect(edgePage.result).toMatchObject({ browser: 'edge', url: 'edge://extensions/?id=x', profile: 'Profile 2', opened: false })
    expect(chromePage.result).toMatchObject({ url: 'about:blank' })
  }, SCRIPT_TIMEOUT_MS)

  it('rejects an unsupported browser family', async () => {
    expect(await runScript('chrome-is-running.js', ['--browser', 'firefox'])).toMatchObject({ status: 2, result: { ok: false } })
  }, SCRIPT_TIMEOUT_MS)
})

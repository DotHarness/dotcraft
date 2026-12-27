import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppSettings } from '../settings'
import {
  recordBrowserPluginInstall,
  recordBrowserPluginUninstall,
  shouldInstallDefaultBrowserPlugin
} from '../plugins/defaultBrowserPlugin'

const catalogEntry = { id: 'browser', key: 'browser@dotcraft-bundled', installed: false, installable: true, enabled: false }

describe('default Browser plugin', () => {
  let workspace: string
  let settings: AppSettings

  beforeEach(() => {
    workspace = mkdtempSync(join(tmpdir(), 'dotcraft-default-browser-'))
    settings = {}
  })
  afterEach(() => rmSync(workspace, { recursive: true, force: true }))

  const shouldInstall = (plugins: Parameters<typeof shouldInstallDefaultBrowserPlugin>[0] = [catalogEntry]) =>
    shouldInstallDefaultBrowserPlugin(plugins, () => settings, workspace)

  function writeConfig(config: unknown): void {
    mkdirSync(join(workspace, '.craft'))
    writeFileSync(join(workspace, '.craft', 'config.json'), JSON.stringify(config))
  }

  it('installs only a missing bundled entry', async () => {
    expect(await shouldInstall()).toBe(true)
    expect(await shouldInstall([])).toBe(false)
    expect(await shouldInstall([{ ...catalogEntry, key: 'browser@someone-else' }])).toBe(false)
    expect(await shouldInstall([catalogEntry, { id: 'browser', key: 'browser', installed: true, enabled: false }])).toBe(false)
  })

  it('leaves a workspace that turned Browser off alone', async () => {
    writeConfig({ Plugins: { DisabledPlugins: ['Browser'] } })
    expect(await shouldInstall()).toBe(false)
  })

  it('remembers an uninstall until the user installs Browser again', async () => {
    const persist = vi.fn()
    const host = { settings, persist }

    recordBrowserPluginUninstall(host, 'plugin/remove', { id: 'computer' })
    expect(await shouldInstall()).toBe(true)

    recordBrowserPluginUninstall(host, 'plugin/remove', { id: 'browser' })
    expect(await shouldInstall()).toBe(false)

    recordBrowserPluginInstall(host, 'plugin/install', { id: 'browser' })
    expect(await shouldInstall()).toBe(true)
    expect(persist).toHaveBeenCalledTimes(2)
  })
})

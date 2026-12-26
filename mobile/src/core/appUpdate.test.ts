import { describe, expect, it } from 'vitest'
import { AppUpdater, isNewer, type AppUpdatePlatform } from './appUpdate'

const DAY_MS = 86_400_000

function setup({ latest = '0.26.0', wifi = true }: { latest?: string; wifi?: boolean } = {}) {
  const phone = {
    latest: latest as string | null,
    wifi,
    now: 10 * DAY_MS,
    checks: 0,
    file: null as string | null,
    downloadFails: false,
    installResult: true as boolean | 'fails',
    downloadGate: null as Promise<void> | null,
  }
  const platform: AppUpdatePlatform = {
    async latestVersion() {
      phone.checks += 1
      if (!phone.latest) throw new Error('offline')
      return phone.latest
    },
    onWifi: async () => phone.wifi,
    isDownloaded: (version) => phone.file === version,
    async download(version, onPercent) {
      onPercent(50)
      await phone.downloadGate
      if (phone.downloadFails) throw new Error('interrupted')
      phone.file = version
    },
    discard: () => {
      phone.file = null
    },
    async install() {
      if (phone.installResult === 'fails') throw new Error('rejected')
      return phone.installResult
    },
  }
  const updater = new AppUpdater('0.25.0', platform, () => phone.now)
  return { phone, updater, state: () => updater.store.getState() }
}

describe('isNewer', () => {
  it('compares each part as a number', () => {
    expect(isNewer('0.10.0', '0.9.3')).toBe(true)
    expect(isNewer('1.0.0', '0.99.9')).toBe(true)
    expect(isNewer('0.9.3', '0.10.0')).toBe(false)
    expect(isNewer('0.25.0', '0.25.0')).toBe(false)
  })
})

describe('AppUpdater', () => {
  it('downloads on Wi-Fi without marking the download as requested', async () => {
    const { phone, updater, state } = setup()
    let release = () => {}
    phone.downloadGate = new Promise((resolve) => (release = resolve))
    const waking = updater.wake()
    await expect.poll(state).toEqual({ phase: 'downloading', version: '0.26.0', percent: 50, requested: false })
    release()
    await waking
    expect(state()).toEqual({ phase: 'ready', version: '0.26.0' })
  })

  it('waits for the user off Wi-Fi, and downloads once Wi-Fi is back', async () => {
    const { phone, updater, state } = setup({ wifi: false })
    await updater.wake()
    expect(state()).toEqual({ phase: 'available', version: '0.26.0' })
    phone.wifi = true
    await updater.wake()
    expect(state()).toEqual({ phase: 'ready', version: '0.26.0' })
    expect(phone.checks).toBe(1)
  })

  it('checks again only after a day', async () => {
    const { phone, updater } = setup({ latest: '0.25.0' })
    await updater.wake()
    phone.now += DAY_MS / 2
    await updater.wake()
    expect(phone.checks).toBe(1)
    phone.now += DAY_MS
    await updater.wake()
    expect(phone.checks).toBe(2)
  })

  it('reports a failed check only when the user started it', async () => {
    const { phone, updater, state } = setup()
    phone.latest = null
    await updater.wake()
    expect(state().phase).toBe('idle')
    await updater.check()
    expect(state().phase).toBe('checkFailed')
    phone.latest = '0.26.0'
    await updater.wake()
    expect(state().phase).toBe('ready')
  })

  it('offers a failed download again', async () => {
    const { phone, updater, state } = setup({ wifi: false })
    phone.downloadFails = true
    await updater.wake()
    await updater.download()
    expect(state()).toEqual({ phase: 'failed', version: '0.26.0', requested: true })
    phone.downloadFails = false
    await updater.download()
    expect(state().phase).toBe('ready')
  })

  it('reuses a finished download and drops it once installed', async () => {
    const { phone, updater, state } = setup({ wifi: false })
    phone.file = '0.26.0'
    await updater.wake()
    expect(state().phase).toBe('ready')
    phone.latest = '0.25.0'
    await updater.check()
    expect(state().phase).toBe('latest')
    expect(phone.file).toBeNull()
  })

  it('keeps the update ready when the user declines, and downloads it again after a failed install', async () => {
    const { phone, updater, state } = setup()
    await updater.wake()
    phone.installResult = false
    await updater.install()
    expect(state()).toEqual({ phase: 'ready', version: '0.26.0' })
    phone.installResult = 'fails'
    await updater.install()
    expect(state().phase).toBe('failed')
    expect(phone.file).toBeNull()
    await updater.download()
    expect(state().phase).toBe('ready')
  })
})

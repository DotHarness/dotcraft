import { createStore, type Store } from './store'

export type AppUpdateState =
  | { phase: 'idle' | 'checking' | 'latest' | 'checkFailed' }
  | { phase: 'available' | 'ready' | 'installing'; version: string }
  | { phase: 'downloading'; version: string; percent: number; requested: boolean }
  | { phase: 'failed'; version: string; requested: boolean }

export interface AppUpdatePlatform {
  latestVersion(): Promise<string>
  onWifi(): Promise<boolean>
  isDownloaded(version: string): boolean
  download(version: string, onPercent: (percent: number) => void): Promise<void>
  discard(): void
  /** Resolves to false when the user declines. */
  install(version: string): Promise<boolean>
}

const CHECK_INTERVAL_MS = 86_400_000

export function isNewer(version: string, than: string): boolean {
  const left = version.split('.').map(Number)
  const right = than.split('.').map(Number)
  const index = left.findIndex((part, position) => part !== right[position])
  return index >= 0 && left[index] > right[index]
}

export class AppUpdater {
  readonly store: Store<AppUpdateState, AppUpdateState> = createStore<AppUpdateState, AppUpdateState>((_, next) => next, { phase: 'idle' })
  private checkedAt = 0
  private waking = false

  constructor(
    private readonly installed: string,
    private readonly platform: AppUpdatePlatform,
    private readonly now: () => number = Date.now,
  ) {}

  async wake(): Promise<void> {
    if (this.waking || this.busy) return
    this.waking = true
    try {
      const state = this.store.getState()
      if (this.now() - this.checkedAt > CHECK_INTERVAL_MS) await this.offer(await this.platform.latestVersion())
      else if (state.phase === 'available') await this.offer(state.version)
    } catch {
      // The next wake checks again.
    } finally {
      this.waking = false
    }
  }

  async check(): Promise<void> {
    this.store.dispatch({ phase: 'checking' })
    try {
      await this.offer(await this.platform.latestVersion())
    } catch {
      if (this.store.getState().phase === 'checking') this.store.dispatch({ phase: 'checkFailed' })
    }
  }

  async download(): Promise<void> {
    const state = this.store.getState()
    if (state.phase !== 'available' && state.phase !== 'failed') return
    await this.fetch(state.version, true)
  }

  async install(): Promise<void> {
    const state = this.store.getState()
    if (state.phase !== 'ready') return
    const { version } = state
    this.store.dispatch({ phase: 'installing', version })
    try {
      if (!(await this.platform.install(version))) this.store.dispatch({ phase: 'ready', version })
    } catch {
      this.platform.discard()
      this.store.dispatch({ phase: 'failed', version, requested: true })
    }
  }

  private get busy(): boolean {
    const { phase } = this.store.getState()
    return phase === 'downloading' || phase === 'installing'
  }

  private async offer(version: string): Promise<void> {
    const wifi = await this.platform.onWifi()
    if (this.busy) return
    this.checkedAt = this.now()
    if (!isNewer(version, this.installed)) {
      this.platform.discard()
      this.store.dispatch({ phase: 'latest' })
    } else if (this.platform.isDownloaded(version)) {
      this.store.dispatch({ phase: 'ready', version })
    } else if (wifi) {
      await this.fetch(version, false)
    } else {
      this.store.dispatch({ phase: 'available', version })
    }
  }

  private async fetch(version: string, requested: boolean): Promise<void> {
    this.store.dispatch({ phase: 'downloading', version, percent: 0, requested })
    try {
      await this.platform.download(version, (percent) => this.store.dispatch({ phase: 'downloading', version, percent, requested }))
      this.store.dispatch({ phase: 'ready', version })
    } catch {
      this.checkedAt = 0
      this.store.dispatch({ phase: 'failed', version, requested })
    }
  }
}

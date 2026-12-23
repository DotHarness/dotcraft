import { app, powerMonitor, type ProcessMetric } from 'electron'
import type { HubProcess } from '@dotcraft/sdk/hub'
import type { ProcessMemory, ProcessReading } from '../shared/performanceReadout'
import type { WindowIpcMain } from './windowIpc'
import type { DesktopHubClient } from './desktopHub'

const TICK_MS = 100
const IDLE_STOP_MS = 10_000
const HUB_TIMEOUT_MS = 1_500
// App windows polling together share one reading, so the delay each of them sees covers the whole interval.
const SHARED_READING_MS = 1_000

/** Runs only while something keeps reading it. */
class MainDelayMonitor {
  private timer: NodeJS.Timeout | undefined
  private lastTick = 0
  private lastRead = 0
  private worst = 0

  read(): number | undefined {
    this.lastRead = performance.now()
    if (!this.timer) {
      this.restart()
      powerMonitor.on('resume', this.restart)
      this.timer = setInterval(this.tick, TICK_MS)
      return undefined
    }
    const worst = Math.max(this.worst, this.lastRead - this.lastTick - TICK_MS)
    this.worst = 0
    return Math.max(0, Math.round(worst))
  }

  private readonly restart = (): void => {
    this.lastTick = performance.now()
    this.worst = 0
  }

  private readonly tick = (): void => {
    const now = performance.now()
    this.worst = Math.max(this.worst, now - this.lastTick - TICK_MS)
    this.lastTick = now
    if (now - this.lastRead < IDLE_STOP_MS) return
    clearInterval(this.timer)
    this.timer = undefined
    powerMonitor.off('resume', this.restart)
  }
}

interface SharedReading {
  at: number
  mainDelayMs?: number
  metrics: ProcessMetric[]
  hubProcesses: Promise<HubProcess[]>
}

const delayMonitor = new MainDelayMonitor()
let shared: SharedReading | null = null

export function registerProcessPerformanceHandlers({ handleSafe, getHubClient }: {
  handleSafe: WindowIpcMain['handle']
  getHubClient: () => DesktopHubClient
}): void {
  handleSafe('performance:read-processes', async (event): Promise<ProcessReading> => {
    const windowPid = event.sender.getOSProcessId()
    const now = performance.now()
    if (!shared || now - shared.at >= SHARED_READING_MS) {
      shared = {
        at: now,
        mainDelayMs: delayMonitor.read(),
        metrics: app.getAppMetrics(),
        hubProcesses: getHubClient().listProcesses(AbortSignal.timeout(HUB_TIMEOUT_MS)).catch(() => [])
      }
    }
    const { mainDelayMs, metrics, hubProcesses } = shared
    return { mainDelayMs, memory: groupMemory(metrics, await hubProcesses, windowPid) }
  })
}

export function groupMemory(
  metrics: readonly Pick<ProcessMetric, 'pid' | 'type' | 'memory'>[],
  hubProcesses: readonly HubProcess[],
  windowPid: number
): ProcessMemory {
  const memory: ProcessMemory = { window: 0, gpu: 0, main: 0, other: 0 }
  for (const { pid, type, memory: usage } of metrics) {
    // Electron reports private memory on Windows only, matching what Hub reports for its processes.
    const bytes = (usage.privateBytes ?? usage.workingSetSize) * 1024
    if (pid === windowPid) memory.window += bytes
    else if (type === 'GPU') memory.gpu += bytes
    else if (type === 'Browser') memory.main += bytes
    else memory.other += bytes
  }
  for (const process of hubProcesses) {
    if (process.kind === 'hub') {
      memory.hub = process.memoryBytes
      continue
    }
    const appServers = memory.appServers ?? { count: 0, bytes: 0 }
    memory.appServers = { count: appServers.count + 1, bytes: appServers.bytes + process.memoryBytes }
  }
  return memory
}

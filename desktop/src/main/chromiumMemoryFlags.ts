import { app } from 'electron'

const DISABLED_MEMORY_FEATURES = [
  'PartitionAllocLargeThreadCacheSize',
  'MemoryCacheStrongReference'
] as const

interface CommandLineLike {
  getSwitchValue(name: string): string
  appendSwitch(name: string, value?: string): void
}

export function applyChromiumMemoryFlags(commandLine: CommandLineLike = app.commandLine): void {
  const existing = commandLine
    .getSwitchValue('disable-features')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
  const seen = new Set(existing)
  let changed = false
  for (const feature of DISABLED_MEMORY_FEATURES) {
    if (seen.has(feature)) continue
    existing.push(feature)
    seen.add(feature)
    changed = true
  }
  if (changed) {
    commandLine.appendSwitch('disable-features', existing.join(','))
  }
}

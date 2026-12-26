import type { HighlightResultMessage } from './protocol'

type Result = HighlightResultMessage['result']

const MAX_ENTRIES = 100
const MAX_BYTES = 4 * 1024 * 1024
const MAX_ENTRY_BYTES = 1024 * 1024
const IDLE_BYTES = 256 * 1024

function estimateBytes(key: string, result: Result): number {
  let bytes = 128 + key.length * 2
  const sides = 'lines' in result ? [result.lines] : [result.deletion, result.addition]
  for (const lines of sides) {
    bytes += lines.length * 32
    for (const line of lines) {
      if (bytes > MAX_ENTRY_BYTES) return bytes
      for (const span of line) bytes += span.text.length * 2 + (span.style ? 192 : 64)
    }
  }
  return bytes
}

export class HighlightCache {
  private readonly entries = new Map<string, { result: Result; bytes: number }>()
  private bytes = 0

  get counts(): { fileCacheSize: number; diffCacheSize: number } {
    let fileCacheSize = 0
    for (const { result } of this.entries.values()) {
      if ('lines' in result) fileCacheSize++
    }
    return { fileCacheSize, diffCacheSize: this.entries.size - fileCacheSize }
  }

  get(key: string | undefined): Result | undefined {
    if (key === undefined) return undefined
    const entry = this.entries.get(key)
    if (!entry) return undefined
    this.entries.delete(key)
    this.entries.set(key, entry)
    return entry.result
  }

  has(key: string): boolean {
    return this.entries.has(key)
  }

  set(key: string, result: Result): void {
    const bytes = estimateBytes(key, result)
    if (bytes > MAX_ENTRY_BYTES) return
    this.remove(key)
    this.entries.set(key, { result, bytes })
    this.bytes += bytes
    this.trim(MAX_BYTES)
  }

  trimIdle(): void {
    for (const [key, entry] of this.entries) {
      if (entry.bytes > IDLE_BYTES) this.remove(key)
    }
    this.trim(IDLE_BYTES)
  }

  private trim(budget: number): void {
    for (const key of this.entries.keys()) {
      if (this.bytes <= budget && this.entries.size <= MAX_ENTRIES) break
      this.remove(key)
    }
  }

  private remove(key: string): void {
    const entry = this.entries.get(key)
    if (!entry) return
    this.entries.delete(key)
    this.bytes -= entry.bytes
  }

  clear(): void {
    this.entries.clear()
    this.bytes = 0
  }
}

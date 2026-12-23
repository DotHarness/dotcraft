export interface ProcessMemory {
  /** The renderer of the window that asked. */
  window: number
  gpu: number
  main: number
  other: number
  /** Absent when Hub did not answer. */
  hub?: number
  appServers?: { count: number; bytes: number }
}

export interface ProcessReading {
  /** The most a main-process timer ran late since the previous reading. Absent on the first. */
  mainDelayMs?: number
  memory: ProcessMemory
}

export interface FrameReading {
  fps: number
  longestFrameMs: number
}

export function totalMemory(memory: ProcessMemory): number {
  return memory.window + memory.gpu + memory.main + memory.other
    + (memory.hub ?? 0) + (memory.appServers?.bytes ?? 0)
}

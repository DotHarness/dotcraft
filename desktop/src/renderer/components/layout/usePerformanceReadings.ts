import { useEffect, useState } from 'react'
import type { FrameReading, ProcessReading } from '../../../shared/performanceReadout'
import { watchFrames } from './performanceFrames'

const PROCESS_INTERVAL_MS = 2_000

export interface PerformanceReadings {
  frames: FrameReading | null
  processes: ProcessReading | null
}

export function usePerformanceReadings(active: boolean): PerformanceReadings {
  const [frames, setFrames] = useState<FrameReading | null>(null)
  const [processes, setProcesses] = useState<ProcessReading | null>(null)

  useEffect(() => active ? watchFrames(setFrames) : undefined, [active])

  useEffect(() => {
    if (!active) return
    let stopped = false
    let timer: number | undefined
    const read = async (): Promise<void> => {
      if (!document.hidden) {
        const reading = await window.api.performance.readProcesses().catch(() => null)
        if (stopped) return
        setProcesses(reading)
      }
      timer = window.setTimeout(() => void read(), PROCESS_INTERVAL_MS)
    }
    void read()
    return () => {
      stopped = true
      window.clearTimeout(timer)
    }
  }, [active])

  return { frames, processes }
}

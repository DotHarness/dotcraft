import { describe, expect, it, vi } from 'vitest'
import { totalMemory } from '../../shared/performanceReadout'

vi.mock('electron', () => ({ app: {}, powerMonitor: {} }))

const { groupMemory } = await import('../processPerformance')

const KB = 1024

function metric(pid: number, type: 'Browser' | 'Tab' | 'GPU' | 'Utility', workingSetSize: number, privateBytes?: number) {
  return { pid, type, memory: { workingSetSize, peakWorkingSetSize: workingSetSize, privateBytes } }
}

describe('groupMemory', () => {
  it('separates the asking window from other renderers and prefers private memory', () => {
    const memory = groupMemory(
      [metric(1, 'Browser', 10, 100), metric(2, 'Tab', 10, 200), metric(3, 'Tab', 10, 30), metric(4, 'GPU', 40), metric(5, 'Utility', 5)],
      [
        { kind: 'hub', pid: 6, memoryBytes: 7 * KB },
        { kind: 'appServer', pid: 7, memoryBytes: 8 * KB },
        { kind: 'appServer', pid: 8, memoryBytes: 9 * KB }
      ],
      2
    )
    expect(memory).toEqual({
      window: 200 * KB,
      gpu: 40 * KB,
      main: 100 * KB,
      other: 35 * KB,
      hub: 7 * KB,
      appServers: { count: 2, bytes: 17 * KB }
    })
    expect(totalMemory(memory)).toBe(399 * KB)
  })

  it('leaves Hub and AppServers out when Hub did not answer', () => {
    const memory = groupMemory([metric(1, 'Browser', 10)], [], 2)
    expect(memory).not.toHaveProperty('hub')
    expect(memory).not.toHaveProperty('appServers')
  })
})

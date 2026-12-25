import { describe, expect, it } from 'vitest'
import { followUpMethod, showsRunning } from './chatState'

describe('follow-up method', () => {
  it('steers a running turn, enqueues during maintenance, and starts when idle', () => {
    expect(followUpMethod(null)).toBe('start')
    expect(followUpMethod({ running: false, busy: false })).toBe('start')
    expect(followUpMethod({ running: true, busy: true, activeTurnId: 't' })).toBe('steer')
    expect(followUpMethod({ running: true, busy: true, waitingOnApproval: true, activeTurnId: 't' })).toBe('steer')
    expect(followUpMethod({ busy: true, maintenanceKind: 'compacting' })).toBe('enqueue')
    expect(followUpMethod({ running: true, busy: true, activeTurnId: 't', maintenanceKind: 'compacting' })).toBe('enqueue')
  })
})

describe('running mark', () => {
  it('shows background work at once and a wait on a terminal after the result is read', () => {
    expect(showsRunning({}, 'done', false)).toBe(false)
    expect(showsRunning({ hasBackgroundWork: true }, 'done', true)).toBe(true)
    expect(showsRunning({ waitingOnTerminal: true }, 'done', true)).toBe(false)
    expect(showsRunning({ waitingOnTerminal: true }, 'done', false)).toBe(true)
    expect(showsRunning({ waitingOnTerminal: true }, 'failed', false)).toBe(false)
  })
})

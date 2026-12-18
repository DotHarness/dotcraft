import { describe, expect, it } from 'vitest'
import { validateExternalAppServerEndpoint } from './externalProjects'

describe('externalProjects', () => {
  it('accepts wss endpoints and strips embedded or explicit tokens from safeEndpoint', () => {
    const withExplicit = validateExternalAppServerEndpoint('wss://team.example.com/ws/project-1', 'secret-123')
    expect(withExplicit.safeEndpoint).toBe('wss://team.example.com/ws/project-1')
    expect(withExplicit.connectUrl).toBe('wss://team.example.com/ws/project-1?token=secret-123')
    expect(withExplicit.tokenPresent).toBe(true)

    const withEmbedded = validateExternalAppServerEndpoint('wss://team.example.com/ws?foo=1&token=abc')
    expect(withEmbedded.safeEndpoint).toBe('wss://team.example.com/ws?foo=1')
    expect(withEmbedded.connectUrl).toBe('wss://team.example.com/ws?foo=1&token=abc')
    expect(withEmbedded.tokenPresent).toBe(true)

    const withMixedCaseAndCreds = validateExternalAppServerEndpoint(
      'wss://alice:pass123@team.example.com/ws?foo=1&Token=old-tok&TOKEN=dup',
      'new-tok'
    )
    expect(withMixedCaseAndCreds.safeEndpoint).toBe('wss://team.example.com/ws?foo=1')
    expect(withMixedCaseAndCreds.connectUrl).toBe('wss://alice:pass123@team.example.com/ws?foo=1&token=new-tok')
    expect(withMixedCaseAndCreds.tokenPresent).toBe(true)
  })

  it('permits ws:// only for loopback hosts and rejects non-loopback ws://', () => {
    expect(validateExternalAppServerEndpoint('ws://127.0.0.1:9100/ws').safeEndpoint).toBe('ws://127.0.0.1:9100/ws')
    expect(validateExternalAppServerEndpoint('ws://localhost:9100/ws').safeEndpoint).toBe('ws://localhost:9100/ws')
    expect(validateExternalAppServerEndpoint('ws://[::1]:9100/ws').safeEndpoint).toBe('ws://[::1]:9100/ws')

    expect(() => validateExternalAppServerEndpoint('ws://team.example.com:9100/ws')).toThrow('wss://')
    expect(() => validateExternalAppServerEndpoint('https://team.example.com/ws')).toThrow('wss://')
  })

})

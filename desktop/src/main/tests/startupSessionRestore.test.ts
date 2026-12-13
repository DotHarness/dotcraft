import { describe, expect, it } from 'vitest'
import {
  normalizeLastSessionTarget,
  normalizeStartScreenMode
} from '../../shared/startupSessionRestore'
import { mergeUpdatedSettings } from '../settingsMerge'
import { shouldRestoreLastSession } from '../startupSessionRestore'

describe('startupSessionRestore shared normalization', () => {
  it('defaults startScreen to last and accepts newChat', () => {
    expect(normalizeStartScreenMode(undefined)).toBe('last')
    expect(normalizeStartScreenMode('last')).toBe('last')
    expect(normalizeStartScreenMode('unknown')).toBe('last')
    expect(normalizeStartScreenMode('newChat')).toBe('newChat')
  })

  it('normalizes valid conversation and built-in view targets and drops empty new-chat targets', () => {
    expect(
      normalizeLastSessionTarget({
        projectKey: 'C:\\Repo\\App\\',
        mainView: 'conversation',
        threadId: '  thread-1  '
      })
    ).toEqual({
      projectKey: 'c:/repo/app',
      mainView: 'conversation',
      threadId: 'thread-1'
    })

    expect(
      normalizeLastSessionTarget({
        projectKey: '/repo/app',
        mainView: 'conversation'
      })
    ).toBeUndefined()

    expect(
      normalizeLastSessionTarget({
        projectKey: '/repo/app',
        mainView: 'skills',
        threadId: 'ignored'
      })
    ).toEqual({
      projectKey: '/repo/app',
      mainView: 'skills'
    })

    expect(
      normalizeLastSessionTarget({
        projectKey: '/repo/app',
        mainView: 'desktop-plugin:acme:panel'
      })
    ).toBeUndefined()
  })

})

describe('shouldRestoreLastSession', () => {
  it('enables restore on normal cold startup when workspace exists and startScreen is last', () => {
    expect(
      shouldRestoreLastSession({
        workspace: '/repo/app',
        argv: ['dotcraft'],
        settings: {},
        hasPendingNavigation: false
      })
    ).toBe(true)
  })

  it('disables restore when startScreen is newChat, workspace is missing, or explicit overrides exist', () => {
    expect(
      shouldRestoreLastSession({
        workspace: '/repo/app',
        argv: ['dotcraft'],
        settings: { startScreen: 'newChat' },
        hasPendingNavigation: false
      })
    ).toBe(false)

    expect(
      shouldRestoreLastSession({
        workspace: null,
        argv: ['dotcraft'],
        settings: { startScreen: 'last' },
        hasPendingNavigation: false
      })
    ).toBe(false)

    for (const argv of [
      ['dotcraft', '--workspace', '/repo/other'],
      ['dotcraft', '--no-workspace'],
      ['dotcraft', '--remote', 'ws://127.0.0.1:9000/ws'],
      ['dotcraft', 'dotcraft://workspace/open?path=%2Frepo%2Fapp&threadId=t1'],
      ['dotcraft', 'dotcraft://thread/new?workspace=%2Frepo%2Fapp'],
      ['dotcraft', 'dotcraft://settings/computer-control']
    ]) {
      expect(
        shouldRestoreLastSession({
          workspace: '/repo/app',
          argv,
          settings: { startScreen: 'last' },
          hasPendingNavigation: false
        })
      ).toBe(false)
    }

    expect(
      shouldRestoreLastSession({
        workspace: '/repo/app',
        argv: ['dotcraft'],
        settings: { startScreen: 'last' },
        hasPendingNavigation: true
      })
    ).toBe(false)
  })
})

describe('mergeUpdatedSettings startup session fields', () => {
  it('updates startScreen and clears lastSessionTarget when null is passed', () => {
    const merged = mergeUpdatedSettings(
      {
        startScreen: 'last',
        lastSessionTarget: { projectKey: '/repo/app', mainView: 'conversation', threadId: 't1' }
      },
      { startScreen: 'newChat', lastSessionTarget: null }
    )
    expect(merged.startScreen).toBe('newChat')
    expect(merged.lastSessionTarget).toBeUndefined()
  })
})

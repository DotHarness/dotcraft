import { afterEach, describe, expect, it } from 'vitest'
import type { FakeComputer } from '../demo/fakeComputer'
import { createStudio } from '../demo/seed'
import { createHarness, waitFor, type Harness } from '../test/harness'
import { changesWorkspaceApproval, controlsOf, effectiveSpeed, supportedSpeeds, workspaceApprovalOf } from './threadConfig'

const harnesses: Harness[] = []

afterEach(() => {
  for (const harness of harnesses.splice(0)) harness.session.dispose()
})

describe('approval policy shown for a chat', () => {
  it('shows an explicit policy as set, otherwise the case-insensitive workspace default, and detects changes to it', () => {
    expect(controlsOf({ approvalPolicy: 'prompt' }, 'autoApprove').approvalPolicy).toBe('prompt')
    expect(controlsOf({ approvalPolicy: 'autoApprove' }, 'prompt').approvalPolicy).toBe('autoApprove')
    expect(controlsOf({ approvalPolicy: 'default' }, 'autoApprove').approvalPolicy).toBe('autoApprove')
    expect(controlsOf({ approvalPolicy: 'deny' }, 'autoApprove').approvalPolicy).toBe('autoApprove')
    expect(controlsOf({}, 'autoApprove').approvalPolicy).toBe('autoApprove')
    expect(controlsOf(null, 'prompt').approvalPolicy).toBe('prompt')

    expect(workspaceApprovalOf({ Permissions: { DefaultApprovalPolicy: 'autoApprove' } })).toBe('autoApprove')
    expect(workspaceApprovalOf({ permissions: { defaultApprovalPolicy: 'autoApprove' } })).toBe('autoApprove')
    expect(workspaceApprovalOf({ Permissions: { DefaultApprovalPolicy: 'default' } })).toBe('prompt')
    expect(workspaceApprovalOf({})).toBe('prompt')

    expect(changesWorkspaceApproval(['Permissions.DefaultApprovalPolicy'])).toBe(true)
    expect(changesWorkspaceApproval(['Permissions'])).toBe(true)
    expect(changesWorkspaceApproval(['Permissions.SomethingElse', 'providers'])).toBe(false)
  })
})

describe('speed shown for a chat', () => {
  it.each([
    { advertised: ['standard', 'fast', 'ultrafast'], choices: ['standard', 'fast', 'ultrafast'], active: 'ultrafast' },
    { advertised: ['standard', 'ultrafast'], choices: ['standard', 'ultrafast'], active: 'ultrafast' },
    { advertised: ['standard', 'fast'], choices: ['standard', 'fast'], active: 'standard' },
  ])('reflects the catalog capability $advertised', ({ advertised, choices, active }) => {
    const model = { id: 'atlas', speed: { supportedModes: advertised, defaultMode: 'standard' } }
    const modes = supportedSpeeds(model)
    const controls = controlsOf({ speed: 'ultrafast' }, 'prompt')
    expect(modes).toEqual(choices)
    expect(effectiveSpeed(controls.speed, modes)).toBe(active)
  })
})

describe('settings that change on the computer', () => {
  function studio(): FakeComputer {
    const computer = createStudio(new Date())
    computer.streamDelayMs = 1
    return computer
  }

  it('reads it once per project connection and follows config/changed', async () => {
    const computer = studio()
    const project = computer.projects.find((entry) => entry.name === 'dotcraft')!
    project.approvalDefault = 'autoApprove'
    const harness = createHarness([computer])
    harnesses.push(harness)
    await harness.session.boot()
    await waitFor(() => harness.computerState().link === 'online' && !harness.computerState().syncing)
    expect(harness.computerState().models[project.id].approvalDefault).toBe('autoApprove')
    const reads = computer.calls.filter((call) => call.method === 'config/read').length

    computer.setApprovalDefault(project.id, 'default')
    await waitFor(() => harness.computerState().models[project.id].approvalDefault === 'prompt')
    expect(computer.calls.filter((call) => call.method === 'config/read')).toHaveLength(reads + 1)
  })

  it('offers a provider that is added after the models were loaded', async () => {
    const computer = studio()
    const project = computer.projects.find((entry) => entry.name === 'dotcraft')!
    const harness = createHarness([computer])
    harnesses.push(harness)
    await harness.session.boot()
    await waitFor(() => harness.computerState().link === 'online' && !harness.computerState().syncing)
    await harness.link().loadModels(project.id)

    computer.addProvider(project.id, { ...computer.providers[0], id: 'team:shared', displayName: 'Shared' })
    await waitFor(() => harness.computerState().models[project.id].providers.some((entry) => entry.id === 'team:shared'))
  })
})

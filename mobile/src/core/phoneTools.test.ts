import { afterEach, describe, expect, it } from 'vitest'
import { createStudio } from '../demo/seed'
import { createHarness, waitFor, type Harness } from '../test/harness'
import { plainMessage } from './draft'
import { NEXT_STEP_TRIGGER } from './nextStep'

const harnesses: Harness[] = []

async function openChat() {
  const computer = createStudio(new Date())
  computer.streamDelayMs = 1
  const harness = createHarness([computer])
  harnesses.push(harness)
  void harness.session.boot()
  await waitFor(() => harness.computerState()?.link === 'online' && !harness.computerState().syncing)
  const key = Object.values(harness.computerState().chats).find((chat) => chat.title === 'Explain the release script')!.key
  harness.link().openChat(key)
  await waitFor(() => harness.computerState().details[key]?.loading === false)
  return { computer, harness, key, threadId: harness.computerState().chats[key].threadId }
}

afterEach(() => {
  for (const harness of harnesses.splice(0)) harness.session.dispose()
})

const ASK = { recap: 'Fixed.', ask: 'Commit?', actions: [{ label: 'Commit' }] }

describe('phone tools', () => {
  it('answers WrapUp and declines every other tool so another client can answer it', async () => {
    const { computer, threadId } = await openChat()
    expect(await computer.callTool(threadId, 'desktop_conversation', 'WrapUp', ASK)).toMatchObject({ result: { success: true, structuredContent: { shown: true } } })
    for (const [namespace, tool] of [['desktop_conversation', 'CreateThread'], ['desktop', 'WrapUp'], ['desktop', 'ListThreads']]) {
      const reply = await computer.callTool(threadId, namespace, tool, ASK)
      expect(reply).toHaveProperty('error')
      expect(reply).not.toHaveProperty('result')
    }
  })

  it('never declares tools when it resumes a chat', async () => {
    const { computer } = await openChat()
    expect(computer.calls.filter((call) => call.method === 'thread/resume').every((call) => !('dynamicTools' in call.params))).toBe(true)
  })

  it('names the trigger of a button reply', async () => {
    const { computer, harness, key } = await openChat()
    await harness.link().send(key, plainMessage('Commit'), NEXT_STEP_TRIGGER)
    expect(computer.calls.findLast((call) => call.method === 'turn/start')!.params).toMatchObject({ turnTrigger: 'nextStep' })
  })

  it('keeps a closed box closed after the chat reloads and the app restarts', async () => {
    const { harness, key } = await openChat()
    harness.link().closeNextStep(key, 'c1')
    harness.session.setForeground(false)
    harness.session.setForeground(true)
    await waitFor(() => harness.computerState().link === 'online' && harness.computerState().details[key]?.loading === false)
    expect(harness.computerState().details[key].closedNextStep).toBe('c1')
    harness.session.setForeground(false)
    await waitFor(() => harness.storage.value?.computers[Object.keys(harness.storage.value.computers)[0]].details[key]?.closedNextStep === 'c1')
  })
})

import { describe, expect, it } from 'vitest'
import { mentionedApps } from '../../main/computerUse/mentionedApps'
import { segmentsFromNativeInputParts } from '../components/conversation/parseUserMessageSegments'
import { parseComposerTextWithCatalog, stringifyComposerDraftSegments } from '../components/conversation/richInputSerialization'
import type { ComposerDraftSegment } from '../types/composerDraft'
import { buildComposerInputParts } from '../utils/composeInputParts'

const appId = 'C:\\Program Files (x86)\\Example App\\example.exe'
const segments: ComposerDraftSegment[] = [
  { type: 'app', appId, name: 'Example' },
  { type: 'text', value: ' export the report' }
]

describe('app mentions', () => {
  it('carries the app identity through the sent message and the serialized link', () => {
    const { inputParts } = buildComposerInputParts({ text: '', segments })

    expect(segmentsFromNativeInputParts(inputParts)[0]).toEqual({ type: 'appRef', appId, name: 'Example' })
    expect(parseComposerTextWithCatalog(stringifyComposerDraftSegments(segments), {})).toEqual(segments)
    expect(mentionedApps({ threadId: 'thread', input: inputParts })).toEqual({ threadId: 'thread', appIds: [appId] })
  })

  it('does not treat link text in a message as a mention that approves an app', () => {
    const text = stringifyComposerDraftSegments(segments)
    expect(mentionedApps({ threadId: 'thread', input: buildComposerInputParts({ text }).inputParts })).toBeNull()
  })
})

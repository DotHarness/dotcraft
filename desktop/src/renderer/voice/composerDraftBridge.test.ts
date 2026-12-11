import { describe, expect, it, vi } from 'vitest'
import { useComposerDraftStore } from '../stores/composerDraftStore'

import {
  appendVoiceTranscript,
  appendTranscriptToDraft,
  captureComposerVoiceSubmitter,
  forgetComposerVoiceOrigin,
  isAvailableComposerVoiceOrigin,
  registerComposerVoiceTarget,
  releaseComposerVoiceSubmitter,
  retainComposerVoiceSubmitter
} from './composerDraftBridge'

describe('appendTranscriptToDraft', () => {
  it('trims and inserts exactly one separating space', () => {
    const result = appendTranscriptToDraft({
      text: 'Existing',
      segments: [{ type: 'text', value: 'Existing' }],
      images: [],
      files: []
    }, '  spoken words  ')

    expect(result.text).toBe('Existing spoken words')
    expect(result.segments).toEqual([{ type: 'text', value: 'Existing spoken words' }])
    expect(appendTranscriptToDraft({
      text: 'Existing ',
      segments: [{ type: 'text', value: 'Existing ' }],
      images: [],
      files: []
    }, 'words').text).toBe('Existing words')
  })

  it('replaces the line break an emptied editor serializes', () => {
    const result = appendTranscriptToDraft({
      text: '\n',
      segments: [{ type: 'text', value: '\n' }],
      images: [],
      files: []
    }, 'spoken words')

    expect(result.text).toBe('spoken words')
    expect(result.segments).toEqual([{ type: 'text', value: 'spoken words' }])
  })

  it('preserves structured segments and attachments', () => {
    const image = { tempPath: 'image.png', dataUrl: 'data:image/png;base64,AA==', fileName: 'image.png', mimeType: 'image/png' }
    const file = { path: 'README.md', name: 'README.md' }
    const result = appendTranscriptToDraft({
      text: '@README.md',
      segments: [{ type: 'file', relativePath: 'README.md' }],
      images: [image],
      files: [file]
    }, 'describe this')

    expect(result.segments).toEqual([
      { type: 'file', relativePath: 'README.md' },
      { type: 'text', value: ' describe this' }
    ])
    expect(result.images).toEqual([image])
    expect(result.files).toEqual([file])
  })
})

describe('composer voice origins', () => {
  it('accepts mounted and detached Composer origins until forgotten', () => {
    expect(isAvailableComposerVoiceOrigin('welcome-composer:workspace')).toBe(false)
    expect(isAvailableComposerVoiceOrigin('agent-builder-intro')).toBe(false)
    expect(isAvailableComposerVoiceOrigin('ordinary-unmounted-thread')).toBe(false)

    const unregister = registerComposerVoiceTarget('mounted-draft', {
      capture: () => ({ text: '', segments: [], images: [], files: [] }),
      apply: () => {},
      submit: async () => {}
    })
    expect(isAvailableComposerVoiceOrigin('mounted-draft')).toBe(true)
    unregister()
    expect(isAvailableComposerVoiceOrigin('mounted-draft')).toBe(true)
    forgetComposerVoiceOrigin('mounted-draft')
    expect(isAvailableComposerVoiceOrigin('mounted-draft')).toBe(false)
  })

  it('applies a transcript finished while detached when the Composer returns', async () => {
    const unregister = registerComposerVoiceTarget('welcome-composer:hidden', {
      capture: () => ({ text: 'Existing', segments: [{ type: 'text', value: 'Existing' }], images: [], files: [] }),
      apply: () => {},
      submit: async () => {}
    })
    unregister()

    await appendVoiceTranscript('welcome-composer:hidden', 'spoken', false)

    const apply = vi.fn()
    const unregisterAgain = registerComposerVoiceTarget('welcome-composer:hidden', {
      capture: () => ({ text: 'Existing', segments: [], images: [], files: [] }),
      apply,
      submit: async () => {}
    })
    expect(apply).toHaveBeenCalledWith(expect.objectContaining({ text: 'Existing spoken' }))
    unregisterAgain()
    forgetComposerVoiceOrigin('welcome-composer:hidden')
    useComposerDraftStore.getState().clearDraft('welcome-composer:hidden')
  })

  it('retains explicit send after the originating Composer unmounts', async () => {
    const submit = vi.fn(async () => {})
    const unregister = registerComposerVoiceTarget('thread-send', {
      capture: () => ({
        text: 'Existing',
        segments: [{ type: 'text', value: 'Existing' }],
        images: [],
        files: []
      }),
      apply: () => {},
      submit
    })
    const retained = captureComposerVoiceSubmitter('thread-send')
    expect(retained).not.toBeNull()
    retainComposerVoiceSubmitter('session-send', 'thread-send', retained!)
    useComposerDraftStore.getState().saveDraft('thread-send', {
      text: 'Existing',
      segments: [{ type: 'text', value: 'Existing' }],
      images: [],
      files: []
    })
    unregister()

    await appendVoiceTranscript('thread-send', ' spoken ', true, 'session-send')

    expect(submit).toHaveBeenCalledWith(expect.objectContaining({ text: 'Existing spoken' }))
    const apply = vi.fn()
    registerComposerVoiceTarget('thread-send', {
      capture: () => ({ text: '', segments: [], images: [], files: [] }),
      apply,
      submit
    })()
    expect(apply).not.toHaveBeenCalled()
    forgetComposerVoiceOrigin('thread-send')
    releaseComposerVoiceSubmitter('session-send')
    useComposerDraftStore.getState().clearDraft('thread-send')
  })
})

import { describe, expect, it, vi } from 'vitest'
import { useComposerDraftStore } from '../stores/composerDraftStore'

import {
  appendVoiceTranscript,
  appendTranscriptToDraft,
  beginComposerVoiceLive,
  updateComposerVoiceLive,
  captureComposerVoiceSubmitter,
  forgetComposerVoiceOrigin,
  isAvailableComposerVoiceOrigin,
  registerComposerVoiceTarget,
  releaseComposerVoiceSubmitter,
  retainComposerVoiceSubmitter,
  setComposerVoiceLiveVisible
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

describe('live transcript', () => {
  function liveTarget(text = '') {
    const state = { text, live: '' as string | null, visible: null as boolean | null }
    const target = {
      capture: () => {
        const value = state.text + (state.live ?? '')
        return { text: value, segments: [{ type: 'text' as const, value }], images: [], files: [] }
      },
      apply: vi.fn(),
      submit: vi.fn(async () => {}),
      live: {
        begin: (start: { visible: boolean }) => {
          state.live = ''
          state.visible = start.visible
        },
        setVisible: (visible: boolean) => { state.visible = visible },
        hasContent: () => state.text.trim() !== '',
        update: (next: string) => { state.live = ` ${next}` },
        finish: (next: string) => {
          if (state.live === null) return false
          state.text += next ? ` ${next}` : ''
          state.live = null
          return true
        },
        cancel: () => { state.live = null },
        release: () => {
          state.text += state.live ?? ''
          state.live = null
        }
      }
    }
    return { state, target }
  }

  function start(alwaysShow = false) {
    return { alwaysShow, reveal: vi.fn(), ended: vi.fn() }
  }

  it('settles the live range on completion instead of appending again', async () => {
    const { state, target } = liveTarget('Draft')
    const unregister = registerComposerVoiceTarget('live-settle', target)
    beginComposerVoiceLive('live-settle', 'session-1', start())
    updateComposerVoiceLive('live-settle', 'other-session', 'ignored')
    updateComposerVoiceLive('live-settle', 'session-1', 'spoken')
    expect(target.capture().text).toBe('Draft spoken')

    await appendVoiceTranscript('live-settle', 'spoken words', true, 'session-1')

    expect(state.text).toBe('Draft spoken words')
    expect(target.apply).not.toHaveBeenCalled()
    expect(target.submit).toHaveBeenCalledWith(expect.objectContaining({ text: 'Draft spoken words' }))
    expect(useComposerDraftStore.getState().getDraft('live-settle')?.text).toBe('Draft spoken words')
    unregister()
    forgetComposerVoiceOrigin('live-settle')
  })

  it('keeps the live range when a Composer re-registers in the same commit', async () => {
    const { state, target } = liveTarget('Draft')
    const unregister = registerComposerVoiceTarget('live-reregister', target)
    beginComposerVoiceLive('live-reregister', 'session-2', start())
    updateComposerVoiceLive('live-reregister', 'session-2', 'spoken')
    unregister()
    const unregisterAgain = registerComposerVoiceTarget('live-reregister', { ...target, submit: vi.fn(async () => {}) })
    await Promise.resolve()

    await appendVoiceTranscript('live-reregister', 'spoken words', false, 'session-2')

    expect(state.text).toBe('Draft spoken words')
    unregisterAgain()
    forgetComposerVoiceOrigin('live-reregister')
  })

  it('keeps the live text when the Composer leaves and adds only the rest on completion', async () => {
    useComposerDraftStore.getState().clearDraft('live-leave')
    const { state, target } = liveTarget('Draft')
    const unregister = registerComposerVoiceTarget('live-leave', target)
    beginComposerVoiceLive('live-leave', 'session-3', start())
    updateComposerVoiceLive('live-leave', 'session-3', 'spoken')
    unregister()
    await Promise.resolve()
    expect(state).toMatchObject({ text: 'Draft spoken', live: null })

    await appendVoiceTranscript('live-leave', 'spoken words.', false, 'session-3')

    const unregisterAgain = registerComposerVoiceTarget('live-leave', target)
    expect(target.apply).toHaveBeenCalledWith(expect.objectContaining({ text: 'Draft spoken words.' }))
    unregisterAgain()
    forgetComposerVoiceOrigin('live-leave')
  })

  it('starts hidden only for an empty draft unless always shown, and reports when it ends', async () => {
    const empty = liveTarget('')
    const unregisterEmpty = registerComposerVoiceTarget('live-empty', empty.target)
    const emptyStart = start()
    expect(beginComposerVoiceLive('live-empty', 'session-4', emptyStart)).toBe(false)
    setComposerVoiceLiveVisible('live-empty', 'other-session', true)
    expect(empty.state.visible).toBe(false)
    setComposerVoiceLiveVisible('live-empty', 'session-4', true)
    expect(empty.state.visible).toBe(true)
    expect(beginComposerVoiceLive('live-empty', 'session-5', start(true))).toBe(true)
    expect(emptyStart.ended).toHaveBeenCalledTimes(1)

    const drafted = liveTarget('Draft')
    const unregisterDrafted = registerComposerVoiceTarget('live-drafted', drafted.target)
    const draftedStart = start()
    expect(beginComposerVoiceLive('live-drafted', 'session-6', draftedStart)).toBe(true)
    await appendVoiceTranscript('live-drafted', 'spoken', false, 'session-6')
    expect(draftedStart.ended).toHaveBeenCalledTimes(1)
    expect(beginComposerVoiceLive('missing-origin', 'session-7', start())).toBeNull()

    unregisterEmpty()
    unregisterDrafted()
    forgetComposerVoiceOrigin('live-empty')
    forgetComposerVoiceOrigin('live-drafted')
  })
})

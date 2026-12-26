import { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { Keyboard, Linking, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native'
import { sendDraft, type SendFailure } from '../../core/attachments'
import { fuzzyFilter } from '../../core/fuzzyMatch'
import type { DictationError } from '../../core/dictation'
import type { CompactionResult } from '../../core/projectConnection'
import { spokenLanguage } from '../../core/spokenLanguage'
import type { ApprovalPolicy } from '../../core/threadConfig'
import type { Transcriber } from '../../core/transcribers'
import {
  chooseEntry,
  draftPieces,
  editText,
  EMPTY_DRAFT,
  insertSpeech,
  isEmptyDraft,
  matchingEntries,
  referencePicker,
  referenceToken,
  type DraftEdit,
  type MessageDraft,
  type ReferenceEntry,
} from '../../core/draft'
import { deviceLanguages, useI18n } from '../../i18n'
import type { MessageId } from '../../i18n/messages/en'
import { pickFile, pickPhotos } from '../../platform/attachmentPicker'
import { Icon, StopGlyph } from '../icons'
import { Spinner, Txt } from '../parts'
import { type, useTheme } from '../theme'
import { AddMenu } from './AddMenu'
import { ApprovalSheet } from './ApprovalSheet'
import { ComposerAttachments } from './ComposerAttachments'
import { DictationControls } from './DictationControls'
import { ReferencePicker, type ComposerAction } from './ReferencePicker'
import { TranscriberSheet } from './TranscriberSheet'
import { finishRecording, type VoiceInput } from './useVoiceInput'

export interface PendingSend {
  draft: MessageDraft
  sent: Promise<void>
}

const DICTATION_ERROR: Record<DictationError, MessageId> = {
  signIn: 'dictation.signIn',
  apiKey: 'dictation.apiKey',
  usageLimit: 'dictation.usageLimit',
  network: 'dictation.network',
  failed: 'dictation.failed',
  blocked: 'dictation.blocked',
  microphone: 'dictation.microphone',
}

interface ComposerNotice {
  text: string
  action?: { label: string; disabled?: boolean; run: () => void }
}

function SendButton({ label, disabled, busy, onPress }: { label: string; disabled: boolean; busy: boolean; onPress: () => void }) {
  const { colors } = useTheme()
  const filled = busy || !disabled
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: disabled || busy, busy }}
      disabled={disabled || busy}
      onPress={onPress}
      style={[styles.send, { backgroundColor: filled ? colors.textPrimary : colors.sendDisabled }]}
    >
      {busy ? <Spinner size={18} color={colors.bgPrimary} /> : <Icon name="arrowUp" size={18} color={filled ? colors.bgPrimary : colors.textDimmed} strokeWidth={2} />}
    </Pressable>
  )
}

export function Composer({
  running,
  controls,
  autoFocus = false,
  initialDraft = EMPTY_DRAFT,
  clearOnSend = true,
  pendingSend,
  onPendingSettled,
  onDraftChange,
  voice,
  canSend,
  canAttachFiles,
  canPlan,
  references,
  planMode,
  onPlanMode,
  approvalPolicy,
  onApprovalPolicy,
  onCompact,
  onSend,
  onStop,
}: {
  running: boolean
  controls?: ReactNode
  autoFocus?: boolean
  initialDraft?: MessageDraft
  clearOnSend?: boolean
  pendingSend?: PendingSend
  onPendingSettled?: () => void
  onDraftChange?: (draft: MessageDraft) => void
  voice: VoiceInput
  canSend: boolean
  canAttachFiles: boolean
  canPlan: boolean
  references: ReferenceEntry[]
  planMode: boolean
  onPlanMode: (on: boolean) => Promise<void>
  approvalPolicy: ApprovalPolicy | null
  onApprovalPolicy: (policy: ApprovalPolicy) => Promise<void>
  onCompact?: () => Promise<CompactionResult>
  onSend: (draft: MessageDraft) => Promise<void>
  onStop: () => void
}) {
  const { t, locale } = useI18n()
  const { colors } = useTheme()
  const [draft, setDraft] = useState<MessageDraft>(initialDraft)
  const [cursor, setCursor] = useState<number | null>(null)
  const [selection, setSelection] = useState<{ start: number; end: number } | undefined>(undefined)
  const [sending, setSending] = useState(pendingSend !== undefined)
  const [notice, setNotice] = useState<{ text: string; retry: boolean } | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [choosingService, setChoosingService] = useState(false)
  const [choosingPolicy, setChoosingPolicy] = useState(false)
  const { dictation } = voice
  const current = useSyncExternalStore(dictation.subscribe, dictation.getState)
  const awaitingConnection = current.phase === 'failed' && current.error === 'network' && !voice.connected
  const speech = awaitingConnection ? { ...current, phase: 'transcribing' as const, error: null } : current
  const dictating = speech.phase === 'recording' || speech.phase === 'transcribing'
  const shown = dictating ? insertSpeech(draft, speech.at, speech.text).draft : draft
  const input = useRef<TextInput>(null)
  const empty = isEmptyDraft(draft)
  const match = dictating ? null : referencePicker(draft, cursor ?? draft.text.length)
  const matches = match ? matchingEntries(references, match) : []

  useEffect(() => {
    onDraftChange?.(draft)
  }, [draft, onDraftChange])

  useEffect(() => {
    const hidden = Keyboard.addListener('keyboardDidHide', () => input.current?.blur())
    return () => hidden.remove()
  }, [])

  useEffect(() => () => finishRecording(dictation), [dictation])

  const update = (next: (current: MessageDraft) => MessageDraft) => {
    setDraft(next)
    setNotice(null)
    if (speech.phase === 'idle' && speech.error) dictation.cancel()
  }

  const place = ({ draft: next, cursor: at }: DraftEdit) => {
    update(() => next)
    setCursor(at)
    setSelection({ start: at, end: at })
  }

  const settle = (submitted: MessageDraft, failure: SendFailure | null) => {
    if (failure) {
      setDraft(submitted)
      setNotice({ text: failure.kind === 'upload' ? t('composer.uploadFailed', { file: failure.file }) : t('composer.failed'), retry: true })
    } else if (!clearOnSend) {
      setDraft(EMPTY_DRAFT)
    }
    setSending(false)
  }

  const settlePending = useEffectEvent((submitted: MessageDraft, failure: SendFailure | null) => {
    settle(submitted, failure)
    onPendingSettled?.()
  })

  useEffect(() => {
    if (!pendingSend) return
    let current = true
    void sendDraft(pendingSend.draft, () => pendingSend.sent).then((failure) => {
      if (current) settlePending(pendingSend.draft, failure)
    })
    return () => {
      current = false
    }
  }, [pendingSend])

  async function submit(submitted = draft) {
    dictation.cancel()
    setSending(true)
    setNotice(null)
    setDraft(clearOnSend ? EMPTY_DRAFT : submitted)
    if (clearOnSend) setCursor(null)
    settle(submitted, await sendDraft(submitted, onSend))
  }

  const insertDictation = useEffectEvent(() => {
    const { phase, at, text, send } = dictation.getState()
    if (phase !== 'done') return
    const spoken = insertSpeech(draft, at, text)
    if (text && send && canSend) return void submit(spoken.draft)
    dictation.cancel()
    if (text) place(spoken)
  })

  useEffect(() => {
    queueMicrotask(() => insertDictation())
    return dictation.subscribe(() => insertDictation())
  }, [dictation])

  const dictate = (transcriber: Transcriber | null) => {
    if (!transcriber) return setChoosingService(true)
    Keyboard.dismiss()
    setNotice(null)
    void dictation.start(transcriber, spokenLanguage(locale, deviceLanguages()), cursor ?? draft.text.length)
  }

  async function attach(pick: () => Promise<void>) {
    setMenuOpen(false)
    try {
      await pick()
    } catch {
      setNotice({ text: t('composer.attachFailed'), retry: false })
    }
  }

  const addPhotos = () =>
    attach(async () => {
      const picked = await pickPhotos()
      if (picked.length > 0) update((current) => ({ ...current, photos: [...current.photos, ...picked] }))
    })

  const addFile = () =>
    attach(async () => {
      const picked = await pickFile()
      if (picked?.kind === 'tooLarge') setNotice({ text: t('composer.fileTooLarge', { file: picked.name }), retry: false })
      else if (picked) update((current) => ({ ...current, files: [...current.files, picked.file] }))
    })

  const switchPlan = async (on: boolean) => {
    setMenuOpen(false)
    try {
      await onPlanMode(on)
    } catch {
      setNotice({ text: t('controls.failed'), retry: false })
    }
  }

  const compact = async (start: () => Promise<CompactionResult>) => {
    setSending(true)
    try {
      const { outcome, message } = await start()
      if (outcome === 'skipped') setNotice({ text: t('composer.compactSkipped'), retry: false })
      else if (outcome !== 'partial') setNotice({ text: t('composer.compactFailed', { error: message ?? outcome }), retry: false })
    } catch (error) {
      setNotice({ text: t('composer.compactFailed', { error: error instanceof Error ? error.message : String(error) }), retry: false })
    } finally {
      setSending(false)
    }
  }

  const actions: ComposerAction[] = [
    ...(canPlan
      ? [{
          id: 'plan',
          label: t('composer.planMode'),
          description: t(planMode ? 'composer.planOff' : 'composer.planOn'),
          icon: 'listChecks' as const,
          run: () => void switchPlan(!planMode),
        }]
      : []),
    ...(onCompact
      ? [{
          id: 'compact',
          label: t('composer.compact'),
          description: t('composer.compactDescription'),
          icon: 'chevronsDown' as const,
          run: () => void compact(onCompact),
        }]
      : []),
  ]
  const matchedActions =
    match?.trigger === '/' ? fuzzyFilter(actions, match.query, (action) => [action.label, action.id]) : []

  const runAction = (action: ComposerAction) => {
    if (!match) return
    place(editText(draft, draft.text.slice(0, match.start) + draft.text.slice(match.end)))
    action.run()
  }

  const choose = (entry: ReferenceEntry) => {
    if (!match) return
    place(chooseEntry(draft, match, entry))
    input.current?.focus()
  }

  const shownNotice = ((): ComposerNotice | null => {
    if (notice) return { text: notice.text, action: notice.retry ? { label: t('composer.retry'), disabled: sending || !canSend, run: () => void submit() } : undefined }
    if (!speech.error) return null
    const text = t(DICTATION_ERROR[speech.error])
    if (speech.phase === 'failed') return { text, action: { label: t('composer.retry'), disabled: !voice.connected, run: () => void dictation.retry() } }
    return { text, action: speech.error === 'blocked' ? { label: t('dictation.openSettings'), run: () => void Linking.openSettings() } : undefined }
  })()

  return (
    <View style={styles.wrap}>
      {matches.length + matchedActions.length > 0 ? (
        <ReferencePicker
          actions={matchedActions.map((action) => ({ ...action, run: () => runAction(action) }))}
          entries={matches}
          onChoose={choose}
        />
      ) : null}
      {shownNotice ? (
        <View accessibilityRole="alert" style={[styles.notice, { borderColor: colors.failureBorder, backgroundColor: colors.failureFill }]}>
          <Icon name="circleAlert" size={16} color={colors.error} />
          <Txt variant="meta" accessibilityLiveRegion="polite" style={styles.noticeText}>
            {shownNotice.text}
          </Txt>
          {shownNotice.action ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={shownNotice.action.label}
              disabled={shownNotice.action.disabled}
              hitSlop={10}
              onPress={shownNotice.action.run}
              style={({ pressed }) => [styles.noticeAction, (pressed || shownNotice.action?.disabled) && styles.noticeDimmed]}
            >
              <Txt variant="meta" style={styles.noticeRetry}>
                {shownNotice.action.label}
              </Txt>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      <View
        style={[
          styles.card,
          {
            borderColor: colors.composerInputBorder,
            backgroundColor: colors.composerInputBackground,
            boxShadow: colors.shadow1,
          },
        ]}
      >
        <ComposerAttachments
          photos={draft.photos}
          files={draft.files}
          onRemovePhoto={(id) => update((current) => ({ ...current, photos: current.photos.filter((photo) => photo.id !== id) }))}
          onRemoveFile={(id) => update((current) => ({ ...current, files: current.files.filter((file) => file.id !== id) }))}
        />
        <TextInput
          ref={input}
          multiline
          numberOfLines={Platform.OS === 'web' ? 2 : undefined}
          value={Platform.OS === 'web' ? shown.text : undefined}
          autoFocus={autoFocus}
          editable={!dictating}
          selection={selection}
          onChangeText={(value) => {
            const edited = editText(draft, value)
            if (edited.draft.text !== value) return place(edited)
            update(() => edited.draft)
            setCursor(null)
          }}
          onSelectionChange={({ nativeEvent }) => {
            setCursor(nativeEvent.selection.end)
            setSelection(undefined)
          }}
          placeholder={t(planMode && canPlan ? 'composer.placeholderPlan' : 'composer.placeholder')}
          placeholderTextColor={colors.composerPlaceholder}
          accessibilityLabel={t('composer.message')}
          style={[type.text, styles.input, { color: colors.textPrimary }]}
        >
          {draftPieces(shown).map((piece, index) =>
            piece.type === 'text' ? (
              piece.value
            ) : (
              <Text key={index} style={[styles.reference, { color: piece.reference.kind === 'skill' ? colors.refSkill : colors.refBase }]}>
                {referenceToken(piece.reference)}
              </Text>
            ),
          )}
        </TextInput>
        {dictating ? (
          <DictationControls
            speech={speech}
            send={<SendButton label={t('composer.send')} disabled={!canSend || speech.phase === 'transcribing'} busy={speech.send} onPress={() => void dictation.finish(true)} />}
            onCancel={() => dictation.cancel()}
            onFinish={() => void dictation.finish()}
          />
        ) : (
          <View style={styles.bar}>
            <View style={styles.controls}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('composer.add')}
                onPress={() => {
                  Keyboard.dismiss()
                  setMenuOpen(true)
                }}
                hitSlop={4}
                style={({ pressed }) => [styles.round, pressed && { backgroundColor: colors.roundFill }]}
              >
                <Icon name="plus" size={22} color={colors.textPrimary} />
              </Pressable>
              {controls}
            </View>
            {voice.transcribers.length > 0 ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('dictation.start')}
                disabled={!canSend || sending || speech.phase === 'starting'}
                onPress={() => dictate(voice.transcriber)}
                hitSlop={4}
                style={({ pressed }) => [styles.round, pressed && { backgroundColor: colors.roundFill }]}
              >
                <Icon name="mic" size={20} color={canSend ? colors.textPrimary : colors.textDimmed} />
              </Pressable>
            ) : null}
            {running && empty ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('composer.stop')}
                disabled={!canSend}
                onPress={onStop}
                style={[styles.stop, { backgroundColor: canSend ? colors.textPrimary : colors.sendDisabled }]}
              >
                <StopGlyph size={13} color={canSend ? colors.bgPrimary : colors.textDimmed} />
              </Pressable>
            ) : (
              <SendButton label={t('composer.send')} disabled={empty || !canSend} busy={sending} onPress={() => void submit()} />
            )}
          </View>
        )}
      </View>
      <AddMenu
        visible={menuOpen}
        canAttachFiles={canAttachFiles}
        canPlan={canPlan}
        planMode={planMode}
        approvalPolicy={approvalPolicy}
        onClose={() => setMenuOpen(false)}
        onPhoto={() => void addPhotos()}
        onFile={() => void addFile()}
        onPlanMode={(on) => void switchPlan(on)}
        onApprovalPolicy={() => {
          setMenuOpen(false)
          setChoosingPolicy(true)
        }}
      />
      {approvalPolicy ? (
        <ApprovalSheet visible={choosingPolicy} policy={approvalPolicy} onClose={() => setChoosingPolicy(false)} onChange={onApprovalPolicy} />
      ) : null}
      <TranscriberSheet
        visible={choosingService}
        transcribers={voice.transcribers}
        selected={voice.transcriber}
        onClose={() => setChoosingService(false)}
        onChoose={(transcriber) => {
          setChoosingService(false)
          voice.choose(transcriber)
          dictate(transcriber)
        }}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  wrap: { gap: 6 },
  notice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginHorizontal: 10,
    marginBottom: -26,
    paddingTop: 9,
    paddingBottom: 29,
    paddingLeft: 14,
    paddingRight: 8,
    borderWidth: 1,
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
  },
  noticeText: { flex: 1, minWidth: 0 },
  noticeAction: { paddingHorizontal: 8, paddingVertical: 2 },
  noticeRetry: { fontWeight: '600' },
  noticeDimmed: { opacity: 0.5 },
  card: { borderWidth: 1, borderRadius: 26, paddingTop: 6, paddingBottom: 8, paddingHorizontal: 8 },
  reference: { fontWeight: '600' },
  input: { minHeight: 40, maxHeight: 140, paddingTop: 8, paddingBottom: 6, paddingHorizontal: 10, outlineWidth: 0 },
  bar: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  controls: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 4 },
  round: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  stop: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  send: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
})

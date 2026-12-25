import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode
} from 'react'
import { Mic, RotateCcw, Square, X } from 'lucide-react'

import type { MessageKey } from '../../../shared/locales'
import { canTranscribeInCloud, hasVoiceTranscriptionRoute, type VoiceErrorCode } from '../../../shared/voice'
import { useT } from '../../contexts/LocaleContext'
import { useComposerEffectsMode } from '../../utils/appearance'
import { useFeatureGuideStore } from '../../stores/featureGuideStore'
import { isVoiceProcessingForThread, sessionForThread, useVoiceStore, voiceProcessingIntent } from '../../voice/voiceStore'
import { isBlockedMicrophonePermission } from '../../voice/microphoneAccess'
import { ActionTooltip } from '../ui/ActionTooltip'
import { Spinner } from '../ui/Spinner'
import { inSameSideChat } from '../sideChat/sideChatScope'
import { VoiceSetupDialog, type VoiceSetupStage } from './VoiceSetupDialog'
import styles from './VoiceInputControl.module.css'

interface VoiceInputControlProps {
  threadId: string
  enableShortcut?: boolean
  compact?: boolean
}

export function ComposerVoiceInputStatus({ threadId }: VoiceInputControlProps): JSX.Element | null {
  const plain = useComposerEffectsMode() === 'plain'
  const live = useVoiceStore((state) => liveTranscriptFor(state, threadId) != null)
  if (live) return <LiveTranscriptToggle threadId={threadId} waveform={plain} />
  return plain ? <VoiceInputStatus threadId={threadId} /> : null
}

/** A live transcript left behind by a session that never ended must not keep the editor collapsed. */
function liveTranscriptFor(state: ReturnType<typeof useVoiceStore.getState>, threadId: string) {
  const live = state.liveTranscript
  if (live?.threadId !== threadId) return null
  const active = state.recording?.threadId === threadId
    || isVoiceProcessingForThread(state.snapshot, state.finalizing?.threadId, threadId)
  return active ? live : null
}

export function LiveTranscriptEditorFrame({ threadId, children }: { threadId: string; children: ReactNode }): JSX.Element {
  const hidden = useVoiceStore((state) => liveTranscriptFor(state, threadId)?.visible === false)
  return <div className={styles.editorFrame} data-hidden={hidden || undefined}>{children}</div>
}

function LiveTranscriptToggle({ threadId, waveform }: { threadId: string; waveform: boolean }): JSX.Element {
  const t = useT()
  const visible = useVoiceStore((state) => state.liveTranscript?.visible ?? false)
  const recording = useVoiceStore((state) => (
    state.recording?.threadId === threadId ? state.recording : null
  ))
  const setVisible = useVoiceStore((state) => state.setLiveTranscriptVisible)
  const hintActive = useFeatureGuideStore((state) => state.active === 'liveTranscription')
  const wantsHint = !visible && recording != null
  const hint = hintActive && wantsHint
  useEffect(() => {
    if (!wantsHint) return
    useFeatureGuideStore.getState().request('liveTranscription')
    return () => useFeatureGuideStore.getState().withdraw('liveTranscription')
  }, [wantsHint])
  const dismissHint = (): void => useFeatureGuideStore.getState().close('liveTranscription', true)
  const label = t(visible ? 'voice.liveTranscript.hide' : 'voice.liveTranscript.show')
  const toggle = (): void => {
    if (!visible) dismissHint()
    setVisible(threadId, !visible)
  }
  return (
    <div className={styles.liveTranscript}>
      {hint && (
        <div className={styles.liveHint}>
          <button type="button" className={styles.liveHintAction} onClick={toggle}>
            {t('voice.liveTranscript.hint')}
          </button>
          <button
            type="button"
            className={styles.liveHintClose}
            aria-label={t('voice.liveTranscript.dismissHint')}
            onClick={dismissHint}
          >
            <X size={12} aria-hidden />
          </button>
        </div>
      )}
      <ActionTooltip label={hint ? '' : label} placement="top" wrapperStyle={liveToggleWrapperStyle}>
        <button
          type="button"
          className={styles.liveToggle}
          data-waveform={waveform || undefined}
          aria-label={label}
          aria-pressed={visible}
          disabled={!recording}
          onClick={toggle}
        >
          {waveform && recording && <VoiceWaveform level={recording.level} />}
        </button>
      </ActionTooltip>
    </div>
  )
}

export function VoiceInputStatus({ threadId }: VoiceInputControlProps): JSX.Element | null {
  const recording = useVoiceStore((state) => (
    state.recording?.threadId === threadId ? state.recording : null
  ))
  if (!recording) return null
  return (
    <div style={waveformStatusStyle}>
      <VoiceWaveform level={recording.level} />
    </div>
  )
}

export function VoiceInputControl({ threadId, enableShortcut = true, compact = false }: VoiceInputControlProps): JSX.Element {
  const t = useT()
  const initialize = useVoiceStore((state) => state.initialize)
  const snapshot = useVoiceStore((state) => state.snapshot)
  const globalRecording = useVoiceStore((state) => state.recording)
  const globalFinalizing = useVoiceStore((state) => state.finalizing)
  const microphonePermission = useVoiceStore((state) => state.microphonePermission)
  const recording = globalRecording?.threadId === threadId ? globalRecording : null
  const finalizing = globalFinalizing?.threadId === threadId ? globalFinalizing : null
  const localError = useVoiceStore((state) => state.localErrors[threadId])
  const startRecording = useVoiceStore((state) => state.startRecording)
  const cancelRecordingStart = useVoiceStore((state) => state.cancelRecordingStart)
  const stopRecording = useVoiceStore((state) => state.stopRecording)
  const abortRecording = useVoiceStore((state) => state.abortRecording)
  const retry = useVoiceStore((state) => state.retry)
  const openMicrophoneSettings = useVoiceStore((state) => state.openMicrophoneSettings)
  const [setupStage, setSetupStage] = useState<VoiceSetupStage | null>(null)
  const shortcutHeld = useRef(false)
  const shortcutStarting = useRef(false)
  const shortcutReleasePending = useRef(false)
  const pointerTimer = useRef<number | null>(null)
  const pointerHoldActive = useRef(false)
  const pointerStarting = useRef(false)
  const pointerReleasePending = useRef(false)
  const suppressPointerClick = useRef(false)
  const groupRef = useRef<HTMLSpanElement>(null)

  useEffect(() => initialize(), [initialize])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && useVoiceStore.getState().recording?.threadId === threadId) {
        event.preventDefault()
        void abortRecording()
        return
      }
      if (!enableShortcut || event.code !== 'KeyD' || !event.ctrlKey || !event.shiftKey || event.repeat || !document.hasFocus()) return
      if (!inSameSideChat(groupRef.current, event.target)) return
      if (!hasVoiceTranscriptionRoute(useVoiceStore.getState().snapshot)) return
      if (isBlockedMicrophonePermission(useVoiceStore.getState().microphonePermission)) {
        setSetupStage('recovery')
        return
      }
      shortcutHeld.current = true
      shortcutStarting.current = true
      shortcutReleasePending.current = false
      event.preventDefault()
      void startRecording(threadId).finally(() => {
        shortcutStarting.current = false
        if (!shortcutHeld.current || shortcutReleasePending.current) {
          shortcutReleasePending.current = false
          if (useVoiceStore.getState().recording?.threadId === threadId) {
            void useVoiceStore.getState().stopRecording('insert')
          }
        }
      })
    }
    const onKeyUp = (event: KeyboardEvent): void => {
      if (event.code !== 'KeyD' || !shortcutHeld.current) return
      shortcutHeld.current = false
      event.preventDefault()
      if (shortcutStarting.current) shortcutReleasePending.current = true
      else void stopRecording('insert')
    }
    // Capture, so Escape ends the recording before a surrounding dialog can close on it.
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('keyup', onKeyUp)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('keyup', onKeyUp)
      if (pointerTimer.current != null) window.clearTimeout(pointerTimer.current)
      cancelRecordingStart(threadId)
      if (useVoiceStore.getState().recording?.threadId === threadId) {
        void useVoiceStore.getState().stopRecording('insert')
      }
    }
  }, [abortRecording, cancelRecordingStart, enableShortcut, startRecording, stopRecording, threadId])

  const session = sessionForThread(snapshot, threadId)
  const occupied = snapshot.sessions.filter((item) => item.phase !== 'recording').length
    + (globalRecording ? 1 : 0) + (globalFinalizing ? 1 : 0)
  const queueFull = !recording && !finalizing && !session && occupied >= snapshot.capacity
  const routeAvailable = hasVoiceTranscriptionRoute(snapshot)
  const downloadingWithoutRoute = snapshot.model.phase === 'downloading' && !canTranscribeInCloud(snapshot)
  const inserting = voiceProcessingIntent(snapshot, finalizing, threadId) === 'insert'

  const view = useMemo(() => {
    if (recording) return { label: t('voice.control.stop'), disabled: false, kind: 'recording' as const }
    if (finalizing) return { label: t('voice.control.processing'), disabled: true, kind: 'processing' as const }
    if (session?.phase === 'retryable') return { label: t(retryLabelKey(session.errorCode)), disabled: false, kind: 'retry' as const }
    if (session?.phase === 'queued' || session?.phase === 'transcribing') {
      return { label: t('voice.control.processing'), disabled: true, kind: 'processing' as const }
    }
    if (downloadingWithoutRoute) {
      return { label: t('settings.voice.model.downloading'), disabled: true, kind: 'downloading' as const }
    }
    if (queueFull) {
      return { label: t('voice.control.busy'), disabled: true, kind: 'mic' as const }
    }
    if (localError === 'device-missing') {
      return { label: t('voice.control.deviceMissing'), disabled: false, kind: 'mic' as const }
    }
    if (isBlockedMicrophonePermission(microphonePermission)) {
      return { label: t('voice.control.permissionDenied'), disabled: false, kind: 'mic' as const }
    }
    if (localError === 'device-unavailable') {
      return { label: t('voice.control.deviceUnavailable'), disabled: false, kind: 'mic' as const }
    }
    return { label: t('voice.control.start'), disabled: false, kind: 'mic' as const }
  }, [downloadingWithoutRoute, finalizing, localError, microphonePermission, queueFull, recording, session?.errorCode, session?.phase, t])

  async function activate(): Promise<void> {
    if (view.disabled) return
    if (recording) {
      await stopRecording('insert')
      return
    }
    if (session?.phase === 'retryable') {
      await retry(session.sessionId)
      return
    }
    if (!routeAvailable) {
      setSetupStage('setup')
      return
    }
    if (isBlockedMicrophonePermission(microphonePermission)) {
      setSetupStage('recovery')
      return
    }
    await startRecording(threadId)
  }

  async function continueSetup(): Promise<void> {
    if (setupStage === 'setup') {
      setSetupStage(null)
      void window.api.voice.installModel()
      return
    }
    setSetupStage(null)
    await openMicrophoneSettings()
  }

  function onPointerDown(event: ReactPointerEvent<HTMLButtonElement>): void {
    if (
      event.button !== 0
      || view.disabled
      || view.kind !== 'mic'
      || !routeAvailable
      || isBlockedMicrophonePermission(microphonePermission)
    ) return
    event.currentTarget.setPointerCapture?.(event.pointerId)
    clearPointerTimer()
    pointerHoldActive.current = false
    pointerReleasePending.current = false
    suppressPointerClick.current = false
    pointerTimer.current = window.setTimeout(() => {
      pointerTimer.current = null
      pointerHoldActive.current = true
      pointerStarting.current = true
      suppressPointerClick.current = true
      void startRecording(threadId).finally(() => {
        pointerStarting.current = false
        if (pointerReleasePending.current) {
          pointerReleasePending.current = false
          if (useVoiceStore.getState().recording?.threadId === threadId) {
            void useVoiceStore.getState().stopRecording('insert')
          }
        }
      })
    }, POINTER_HOLD_THRESHOLD_MS)
  }

  function onPointerUp(event: ReactPointerEvent<HTMLButtonElement>): void {
    if (event.button !== 0) return
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture?.(event.pointerId)
    }
    if (pointerTimer.current != null) {
      clearPointerTimer()
      return
    }
    finishPointerHold()
  }

  function onPointerCancel(event: ReactPointerEvent<HTMLButtonElement>): void {
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture?.(event.pointerId)
    }
    if (pointerTimer.current != null) clearPointerTimer()
    finishPointerHold()
  }

  function finishPointerHold(): void {
    if (!pointerHoldActive.current) return
    pointerHoldActive.current = false
    if (pointerStarting.current) pointerReleasePending.current = true
    else if (useVoiceStore.getState().recording?.threadId === threadId) {
      void stopRecording('insert')
    }
  }

  function clearPointerTimer(): void {
    if (pointerTimer.current != null) window.clearTimeout(pointerTimer.current)
    pointerTimer.current = null
  }

  const progress = snapshot.model.bytesTotal && snapshot.model.bytesTotal > 0
    ? snapshot.model.bytesDownloaded / snapshot.model.bytesTotal
    : 0.2
  const elapsedMs = recording?.elapsedMs
    ?? finalizing?.durationMs
    ?? (session?.phase === 'queued' || session?.phase === 'transcribing' ? session.durationMs : null)

  return (
    <>
      <span ref={groupRef} className={styles.group}>
        {elapsedMs != null && <time className={styles.timer}>{formatElapsed(elapsedMs)}</time>}
        <ActionTooltip label={view.label} shortcut={enableShortcut && view.kind === 'mic' ? ['Ctrl', 'Shift', 'D'] : undefined} placement="top">
          <button
            type="button"
            aria-label={view.label}
            aria-pressed={recording ? true : undefined}
            aria-busy={inserting || undefined}
            disabled={view.disabled}
            onPointerDown={onPointerDown}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerCancel}
            onClick={() => {
              if (suppressPointerClick.current) {
                suppressPointerClick.current = false
                return
              }
              void activate()
            }}
            className={`dc-composer-icon-control ${styles.control}`}
            data-compact={compact || undefined}
            data-composer-exit-target="voice"
          >
            {view.kind === 'processing' && inserting
              ? <Spinner size={16} />
              : view.kind === 'recording' || view.kind === 'processing'
              ? <Square size={11} fill="currentColor" strokeWidth={0} aria-hidden className={styles.square} />
              : view.kind === 'retry'
                ? <RotateCcw size={16} aria-hidden />
                : view.kind === 'downloading'
                  ? <DownloadRing progress={progress} />
                  : <Mic size={16} aria-hidden />}
          </button>
        </ActionTooltip>
      </span>
      {setupStage && (
        <VoiceSetupDialog
          stage={setupStage}
          onContinue={() => { void continueSetup() }}
          onCancel={() => setSetupStage(null)}
        />
      )}
    </>
  )
}

const POINTER_HOLD_THRESHOLD_MS = 150

function retryLabelKey(code: VoiceErrorCode | undefined): MessageKey {
  if (code === 'network-error') return 'voice.control.retryNetwork'
  if (code === 'auth-required') return 'voice.control.retrySignIn'
  if (code === 'api-key-rejected') return 'voice.control.retryApiKey'
  if (code === 'usage-limit') return 'voice.control.retryUsageLimit'
  return 'voice.control.retry'
}

function VoiceWaveform({ level }: { level: number }): JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const historyRef = useRef<number[]>([])
  const levelRef = useRef(level)

  useEffect(() => {
    levelRef.current = Math.max(0, Math.min(1, level))
  }, [level])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    let animationFrame: number | null = null
    let lastFrameAt = 0
    let frameIndex = 0
    const resizeObserver = new ResizeObserver(() => {
      ensureWaveformCapacity(canvas, historyRef)
      drawWaveform(canvas, historyRef.current)
    })
    resizeObserver.observe(canvas)

    ensureWaveformCapacity(canvas, historyRef)
    drawWaveform(canvas, historyRef.current)

    const tick = (now: number): void => {
      if (now - lastFrameAt >= WAVEFORM_FRAME_INTERVAL_MS) {
        lastFrameAt = now
        historyRef.current.push(toWaveformDisplayLevel(levelRef.current, frameIndex))
        historyRef.current.shift()
        frameIndex += 1
        drawWaveform(canvas, historyRef.current)
      }
      animationFrame = window.requestAnimationFrame(tick)
    }
    animationFrame = window.requestAnimationFrame(tick)

    return () => {
      resizeObserver.disconnect()
      if (animationFrame != null) window.cancelAnimationFrame(animationFrame)
    }
  }, [])
  return <canvas ref={canvasRef} style={waveformStyle} aria-hidden />
}

const WAVEFORM_FRAME_INTERVAL_MS = 50
const WAVEFORM_SILENCE_THRESHOLD = 0.006
const WAVEFORM_SILENCE_LEVELS = [0.012, 0.019, 0.014, 0.023, 0.016, 0.01]

function toWaveformDisplayLevel(level: number, frameIndex: number): number {
  if (level > WAVEFORM_SILENCE_THRESHOLD) return level
  return WAVEFORM_SILENCE_LEVELS[frameIndex % WAVEFORM_SILENCE_LEVELS.length] ?? 0
}

function ensureWaveformCapacity(
  canvas: HTMLCanvasElement,
  historyRef: { current: number[] }
): void {
  const count = Math.max(20, Math.floor(canvas.clientWidth / 4))
  if (historyRef.current.length === count) return
  const previous = historyRef.current.slice(-count)
  historyRef.current = [
    ...Array.from({ length: Math.max(0, count - previous.length) }, () => 0),
    ...previous
  ]
}

function drawWaveform(canvas: HTMLCanvasElement, history: number[]): void {
  const context = canvas.getContext('2d')
  const width = canvas.clientWidth
  const height = canvas.clientHeight
  if (!context || width <= 0 || height <= 0) return

  const ratio = window.devicePixelRatio || 1
  const pixelWidth = Math.round(width * ratio)
  const pixelHeight = Math.round(height * ratio)
  if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
    canvas.width = pixelWidth
    canvas.height = pixelHeight
  }

  context.setTransform(ratio, 0, 0, ratio, 0, 0)
  context.clearRect(0, 0, width, height)
  context.fillStyle = getComputedStyle(canvas).color || '#8b8b8b'

  const slot = width / Math.max(1, history.length)
  const barWidth = Math.max(1, slot * 0.48)
  const center = height / 2
  for (let index = 0; index < history.length; index += 1) {
    const sample = history[index] ?? 0
    const barHeight = Math.max(1, Math.min(height * 0.92, sample * height * 4.8))
    context.globalAlpha = sample > 0.01 ? 0.82 : 0.38
    context.fillRect(index * slot, center - barHeight / 2, barWidth, barHeight)
  }
  context.globalAlpha = 1
}

function DownloadRing({ progress }: { progress: number }): JSX.Element {
  const circumference = 2 * Math.PI * 7
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden>
      <circle cx="10" cy="10" r="7" fill="none" stroke="currentColor" opacity="0.2" strokeWidth="2" />
      <circle
        cx="10"
        cy="10"
        r="7"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeDasharray={circumference}
        strokeDashoffset={circumference * (1 - Math.max(0.05, Math.min(1, progress)))}
        transform="rotate(-90 10 10)"
      />
    </svg>
  )
}

function formatElapsed(elapsedMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(elapsedMs / 1_000))
  return `${Math.floor(totalSeconds / 60)}:${String(totalSeconds % 60).padStart(2, '0')}`
}

const liveToggleWrapperStyle: CSSProperties = {
  display: 'flex',
  flex: 1,
  minWidth: 0
}

const waveformStatusStyle: CSSProperties = {
  display: 'inline-flex',
  flex: 1,
  minWidth: 0,
  alignItems: 'center',
  color: 'var(--composer-footer-text)'
}

const waveformStyle: CSSProperties = {
  display: 'block',
  flex: 1,
  width: '100%',
  minWidth: 80,
  height: 22,
  color: 'var(--composer-footer-text)'
}

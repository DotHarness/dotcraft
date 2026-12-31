import { useEffect, useRef, useState, type KeyboardEvent, type ReactEventHandler, type RefObject } from 'react'
import { useT } from '../../../../contexts/LocaleContext'
import { addToast } from '../../../../stores/toastStore'
import { buildVersionedViewerUrl } from '../../../../utils/viewerUrl'
import { useViewerFileVersion } from '../useViewerFileVersion'
import { SEEK_STEP_SECONDS, seekTarget } from './playback'

export interface Playback<T extends HTMLMediaElement> {
  ref: RefObject<T | null>
  sourceKey: string
  media: {
    src: string
    preload: 'metadata'
    onPlay: () => void
    onPause: () => void
    onTimeUpdate: ReactEventHandler<T>
    onDurationChange: ReactEventHandler<T>
    onRateChange: ReactEventHandler<T>
    onError: () => void
  }
  stale: boolean
  refresh: () => void
  failed: boolean
  retry: () => void
  playing: boolean
  time: number
  duration: number
  rate: number
  setRate: (rate: number) => void
  toggle: () => void
  seekTo: (seconds: number) => void
  saveAs: () => void
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => void
}

export function usePlayback<T extends HTMLMediaElement>(absolutePath: string): Playback<T> {
  const t = useT()
  const { version, stale, refresh } = useViewerFileVersion(absolutePath)
  const ref = useRef<T>(null)
  const [attempt, setAttempt] = useState(0)
  const [failed, setFailed] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [rate, setRate] = useState(1)
  const sourceKey = `${version}:${attempt}`

  useEffect(() => {
    setFailed(false)
    setPlaying(false)
    setTime(0)
  }, [absolutePath, version])

  useEffect(() => {
    const element = ref.current
    if (element && element.readyState >= HTMLMediaElement.HAVE_METADATA && Number.isFinite(element.duration)) setDuration(element.duration)
  }, [absolutePath, sourceKey, failed])

  const toggle = (): void => {
    const element = ref.current
    if (!element) return
    if (element.paused) void element.play().catch(() => {})
    else element.pause()
  }
  const seekTo = (seconds: number): void => {
    const element = ref.current
    if (element) element.currentTime = seekTarget(seconds, element.duration)
  }

  return {
    ref,
    sourceKey,
    media: {
      src: buildVersionedViewerUrl(absolutePath, version),
      preload: 'metadata',
      onPlay: () => setPlaying(true),
      onPause: () => setPlaying(false),
      onTimeUpdate: (event) => setTime(event.currentTarget.currentTime),
      onDurationChange: ({ currentTarget }) => setDuration(Number.isFinite(currentTarget.duration) ? currentTarget.duration : 0),
      onRateChange: (event) => setRate(event.currentTarget.playbackRate),
      onError: () => setFailed(true)
    },
    stale,
    refresh,
    failed,
    retry: () => {
      setFailed(false)
      setAttempt((value) => value + 1)
    },
    playing,
    time,
    duration,
    rate,
    setRate: (value) => {
      if (ref.current) ref.current.playbackRate = value
    },
    toggle,
    seekTo,
    saveAs: () => {
      window.api.workspace.viewer.saveCopyAs({ absolutePath }).catch(() => addToast(t('viewer.actionFailed'), 'warning'))
    },
    onKeyDown: (event) => {
      if (event.target instanceof HTMLButtonElement || (event.target as HTMLElement).dataset.volume) return
      const now = ref.current?.currentTime ?? 0
      if (event.key === ' ') toggle()
      else if (event.key === 'ArrowLeft') seekTo(now - SEEK_STEP_SECONDS)
      else if (event.key === 'ArrowRight') seekTo(now + SEEK_STEP_SECONDS)
      else return
      event.preventDefault()
    }
  }
}

import type { CSSProperties } from 'react'
import { Gauge } from 'lucide-react'
import { useT } from '../../../../contexts/LocaleContext'
import type { ContextMenuItem } from '../../../ui/ContextMenu'
import { formatClock, PLAYBACK_RATES } from './playback'
import styles from './PlaybackControls.module.css'

export function PlaybackRange({ progress, className, ...input }: JSX.IntrinsicElements['input'] & { progress: number }): JSX.Element {
  return (
    <input
      {...input}
      type="range"
      min={0}
      className={className ? `${styles.range} ${className}` : styles.range}
      style={{ '--viewer-playback-progress': `${progress * 100}%` } as CSSProperties}
    />
  )
}

export function SeekBar({ time, duration, onSeek }: { time: number; duration: number; onSeek: (seconds: number) => void }): JSX.Element {
  const t = useT()
  const clock = `${formatClock(time, duration)} / ${formatClock(duration, duration)}`
  return (
    <>
      <PlaybackRange
        progress={duration > 0 ? time / duration : 0}
        max={duration}
        step={0.01}
        value={Math.min(time, duration)}
        disabled={duration === 0}
        aria-label={t('viewer.playback.seek')}
        aria-valuetext={clock}
        onChange={(event) => onSeek(Number(event.currentTarget.value))}
      />
      <span className={styles.time}>{clock}</span>
    </>
  )
}

export function playbackSpeedItem(label: string, rate: number, onPick: (rate: number) => void): ContextMenuItem {
  return {
    label,
    icon: <Gauge size={15} aria-hidden />,
    onClick: () => {},
    submenu: PLAYBACK_RATES.map((value) => ({
      label: `${value}×`,
      selection: 'radio' as const,
      checked: value === rate,
      onClick: () => onPick(value)
    }))
  }
}

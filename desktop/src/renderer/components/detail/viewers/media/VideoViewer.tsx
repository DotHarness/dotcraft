import { useEffect, useRef, useState } from 'react'
import { Download, Maximize2, Minimize2, Pause, PictureInPicture2, Play, Volume2, VolumeX } from 'lucide-react'
import { useT } from '../../../../contexts/LocaleContext'
import { ContextMenu, type ContextMenuPosition } from '../../../ui/ContextMenu'
import { IconButton } from '../../../ui/IconButton'
import { MoreActionsButton } from '../../../ui/MoreActionsButton'
import { FileChangedNotice } from '../FileChangedNotice'
import type { FilePreviewProps } from '../filePreview'
import { UnavailableNotice } from '../UnavailableNotice'
import { PlaybackRange, playbackSpeedItem, SeekBar } from './PlaybackControls'
import { usePlayback } from './usePlayback'
import styles from './VideoViewer.module.css'

const MENU_HEIGHT_ESTIMATE = 112

export function VideoViewer({ absolutePath, relativePath }: FilePreviewProps): JSX.Element {
  const t = useT()
  const playback = usePlayback<HTMLVideoElement>(absolutePath)
  const { ref: videoRef, sourceKey, failed, playing, rate, toggle } = playback
  const rootRef = useRef<HTMLDivElement>(null)
  const [muted, setMuted] = useState(false)
  const [volume, setVolume] = useState(1)
  const [fullscreen, setFullscreen] = useState(false)
  const [pictureInPicture, setPictureInPicture] = useState(false)
  const [menu, setMenu] = useState<ContextMenuPosition | null>(null)

  useEffect(() => {
    const sync = () => setFullscreen(document.fullscreenElement === rootRef.current)
    document.addEventListener('fullscreenchange', sync)
    return () => document.removeEventListener('fullscreenchange', sync)
  }, [])

  useEffect(() => {
    const element = videoRef.current
    if (!element) return
    const enter = () => setPictureInPicture(true)
    const leave = () => setPictureInPicture(false)
    element.addEventListener('enterpictureinpicture', enter)
    element.addEventListener('leavepictureinpicture', leave)
    return () => {
      element.removeEventListener('enterpictureinpicture', enter)
      element.removeEventListener('leavepictureinpicture', leave)
    }
  }, [absolutePath, failed, sourceKey, videoRef])

  if (failed) {
    return (
      <UnavailableNotice
        absolutePath={absolutePath}
        relativePath={relativePath}
        reason={{ kind: 'load', onRetry: playback.retry }}
      />
    )
  }

  const toggleMute = () => {
    const element = videoRef.current
    if (!element) return
    element.muted = !element.muted
    if (!element.muted && element.volume === 0) element.volume = 1
  }
  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {})
    else void rootRef.current?.requestFullscreen().catch(() => {})
  }
  const togglePictureInPicture = () => {
    const element = videoRef.current
    if (!element) return
    if (document.pictureInPictureElement === element) void document.exitPictureInPicture().catch(() => {})
    else void element.requestPictureInPicture().catch(() => {})
  }

  const audible = muted ? 0 : volume
  const muteLabel = muted || volume === 0 ? t('viewer.video.unmute') : t('viewer.video.mute')
  const fullscreenLabel = fullscreen ? t('viewer.video.exitFullscreen') : t('viewer.video.fullscreen')

  return (
    <div ref={rootRef} className={styles.root} tabIndex={0} onKeyDown={playback.onKeyDown} role="region" aria-label={relativePath}>
      {playback.stale && <FileChangedNotice onRefresh={playback.refresh} />}
      <div className={styles.stage} onClick={toggle}>
        <video
          key={sourceKey}
          ref={videoRef}
          className={styles.video}
          {...playback.media}
          playsInline
          onVolumeChange={(event) => {
            setMuted(event.currentTarget.muted)
            setVolume(event.currentTarget.volume)
          }}
          onLoadedMetadata={(event) => {
            event.currentTarget.playbackRate = rate
            event.currentTarget.volume = volume
            event.currentTarget.muted = muted
          }}
        />
      </div>
      <div className={styles.controls}>
        <IconButton
          size={28}
          label={playing ? t('viewer.playback.pause') : t('viewer.playback.play')}
          tooltipLabel={playing ? t('viewer.playback.pause') : t('viewer.playback.play')}
          icon={playing ? <Pause size={16} aria-hidden /> : <Play size={16} aria-hidden />}
          onClick={toggle}
        />
        <SeekBar time={playback.time} duration={playback.duration} onSeek={playback.seekTo} />
        <IconButton
          size={28}
          label={muteLabel}
          tooltipLabel={muteLabel}
          icon={audible === 0 ? <VolumeX size={16} aria-hidden /> : <Volume2 size={16} aria-hidden />}
          onClick={toggleMute}
        />
        <PlaybackRange
          className={styles.volume}
          progress={audible}
          max={1}
          step={0.05}
          value={audible}
          data-volume="true"
          aria-label={t('viewer.video.volume')}
          onChange={(event) => {
            const element = videoRef.current
            if (!element) return
            element.volume = Number(event.currentTarget.value)
            element.muted = element.volume === 0
          }}
        />
        <IconButton
          size={28}
          label={fullscreenLabel}
          tooltipLabel={fullscreenLabel}
          icon={fullscreen ? <Minimize2 size={15} aria-hidden /> : <Maximize2 size={15} aria-hidden />}
          onClick={toggleFullscreen}
        />
        {!fullscreen && (
          <MoreActionsButton
            size={28}
            label={t('viewer.video.options')}
            open={menu != null}
            tooltipPlacement="top"
            onClick={(event) => {
              const rect = event.currentTarget.getBoundingClientRect()
              setMenu({ x: rect.right - 200, y: rect.top - MENU_HEIGHT_ESTIMATE })
            }}
          />
        )}
      </div>
      {menu && (
        <ContextMenu
          position={menu}
          onClose={() => setMenu(null)}
          items={[
            playbackSpeedItem(t('viewer.playback.speed'), rate, (value) => {
              setMenu(null)
              playback.setRate(value)
            }),
            {
              label: t('viewer.video.pictureInPicture'),
              icon: <PictureInPicture2 size={15} aria-hidden />,
              selection: 'checkbox',
              checked: pictureInPicture,
              disabled: !document.pictureInPictureEnabled,
              onClick: () => {
                setMenu(null)
                togglePictureInPicture()
              }
            },
            {
              label: t('viewer.video.saveAs'),
              icon: <Download size={15} aria-hidden />,
              onClick: () => {
                setMenu(null)
                playback.saveAs()
              }
            }
          ]}
        />
      )}
    </div>
  )
}

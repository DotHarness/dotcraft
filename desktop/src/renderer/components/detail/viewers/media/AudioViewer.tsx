import { useState } from 'react'
import { AudioLines, Download, Pause, Play } from 'lucide-react'
import { useT } from '../../../../contexts/LocaleContext'
import { ContextMenu, type ContextMenuPosition } from '../../../ui/ContextMenu'
import pill from '../../../ui/HeaderPill.module.css'
import { IconButton } from '../../../ui/IconButton'
import { MoreActionsButton } from '../../../ui/MoreActionsButton'
import { FileChangedNotice } from '../FileChangedNotice'
import { fileTypeLabel, type FilePreviewProps } from '../filePreview'
import { UnavailableNotice } from '../UnavailableNotice'
import { playbackSpeedItem, SeekBar } from './PlaybackControls'
import { usePlayback } from './usePlayback'
import styles from './AudioViewer.module.css'

const MENU_WIDTH = 200

export function AudioViewer({ absolutePath, relativePath }: FilePreviewProps): JSX.Element {
  const t = useT()
  const playback = usePlayback<HTMLAudioElement>(absolutePath)
  const [menu, setMenu] = useState<ContextMenuPosition | null>(null)

  if (playback.failed) {
    return (
      <UnavailableNotice
        absolutePath={absolutePath}
        relativePath={relativePath}
        reason={{ kind: 'load', onRetry: playback.retry }}
      />
    )
  }

  const toggleLabel = playback.playing ? t('viewer.playback.pause') : t('viewer.playback.play')
  return (
    <div className={styles.root} tabIndex={0} onKeyDown={playback.onKeyDown} role="region" aria-label={relativePath}>
      {playback.stale && <FileChangedNotice onRefresh={playback.refresh} />}
      <audio
        key={playback.sourceKey}
        ref={playback.ref}
        {...playback.media}
        onLoadedMetadata={(event) => { event.currentTarget.playbackRate = playback.rate }}
      />
      <div className={styles.stage}>
        <div className={styles.card}>
          <div className={styles.file}>
            <span className={styles.tile}><AudioLines size={20} aria-hidden /></span>
            <div className={styles.text}>
              <strong className={styles.name}>{relativePath.split(/[\\/]/).pop()}</strong>
              <span className={styles.type}>{t('viewer.audio.type', { type: fileTypeLabel(relativePath)! })}</span>
            </div>
            <IconButton
              size={36}
              radius={18}
              className={pill.pill}
              label={toggleLabel}
              tooltipLabel={toggleLabel}
              icon={playback.playing ? <Pause size={16} aria-hidden /> : <Play size={16} aria-hidden />}
              onClick={playback.toggle}
            />
            <MoreActionsButton
              size={28}
              label={t('viewer.audio.options')}
              open={menu != null}
              onClick={(event) => {
                const { right, bottom } = event.currentTarget.getBoundingClientRect()
                setMenu({ x: right - MENU_WIDTH, y: bottom + 4 })
              }}
            />
          </div>
          <div className={styles.controls}>
            <SeekBar time={playback.time} duration={playback.duration} onSeek={playback.seekTo} />
          </div>
        </div>
      </div>
      {menu && (
        <ContextMenu
          position={menu}
          onClose={() => setMenu(null)}
          items={[
            playbackSpeedItem(t('viewer.playback.speed'), playback.rate, (rate) => {
              setMenu(null)
              playback.setRate(rate)
            }),
            {
              label: t('viewer.audio.saveAs'),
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

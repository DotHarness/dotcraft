import { useEffect, type CSSProperties } from 'react'
import { useConversationStore } from '../../stores/conversationStore'
import { useFeatureGuideStore } from '../../stores/featureGuideStore'
import { useThreadStore } from '../../stores/threadStore'
import { useUIStore } from '../../stores/uiStore'
import { useT } from '../../contexts/LocaleContext'
import { FeatureGuideCoachmark, FeatureGuideMedia } from './FeatureGuide'
import { SegmentedControl } from '../settings/ui/SegmentedControl'
import { ConductorIcon } from '../conductor/ConductorIcon'
import { useConductorByThread } from '../conductor/conductorThread'
import { openSpaceSettings } from '../conductor/spaceDialogs'
import styles from './FeatureGuide.module.css'

export function ConductorModelGuideCard({ onPrimary, onClose, style }: {
  onPrimary: () => void
  onClose: () => void
  style?: CSSProperties
}): JSX.Element {
  const t = useT()
  return (
    <FeatureGuideCoachmark
      style={style}
      media={(
        <FeatureGuideMedia height={144}>
          <div inert className={styles.modelStage}>
            <div className={styles.modelSample}>
              <strong>
                <ConductorIcon size={18} />{t('settings.llm.conductorModelTitle')}
              </strong>
              <SegmentedControl
                ariaLabel={t('conductor.name')}
                value="custom"
                options={[
                  { value: 'inherit', label: t('settings.llm.modelPreferenceInherit') },
                  { value: 'custom', label: t('settings.llm.modelPreferenceCustom') }
                ]}
                onChange={() => {}}
              />
            </div>
          </div>
        </FeatureGuideMedia>
      )}
      title={t('featureGuides.conductorModel.title')}
      body={t('featureGuides.conductorModel.body')}
      primaryLabel={t('featureGuides.conductorModel.action')}
      onPrimary={onPrimary}
      onClose={onClose}
    />
  )
}

const GUIDE = 'conductorModel'

function guideStyle(right: number, menuWidth: number): CSSProperties {
  const width = 300
  const padding = 8
  const gap = 12
  const offset = `calc(100% + ${gap}px)`
  const space = width + gap + padding
  if (window.innerWidth - right - menuWidth >= space) return { right: offset, bottom: 0 }
  if (right >= space) return { left: offset, bottom: 0 }
  return { bottom: offset, right: Math.min(0, window.innerWidth - right - width - padding) }
}

export function ConductorModelFeatureGuide({ right, menuWidth, onOpenSettings }: {
  right: number
  menuWidth: number
  onOpenSettings: () => void
}): JSX.Element | null {
  const active = useFeatureGuideStore((state) => state.active === GUIDE)
  const eligible = useFeatureGuideStore((state) => state.settings?.enabled && !state.settings.guides[GUIDE]?.settled)
  const idle = useConversationStore((state) => state.turnStatus === 'idle')
  const settingsOpen = useUIStore((state) => state.settingsOpen)
  const threadId = useThreadStore((state) => state.activeThreadId)
  const record = useConductorByThread(threadId)
  const ready = eligible && idle && !settingsOpen && record !== null
  const hasCustomModel = !!record?.scope?.conductorModel

  useEffect(() => {
    if (!ready) return
    let mounted = true
    queueMicrotask(() => {
      if (!mounted) return
      const guides = useFeatureGuideStore.getState()
      if (hasCustomModel) guides.settle(GUIDE)
      else guides.request(GUIDE)
    })
    return () => {
      mounted = false
      const guides = useFeatureGuideStore.getState()
      if (guides.active === GUIDE) guides.close(GUIDE, false)
    }
  }, [ready, hasCustomModel])

  if (!active || !record) return null
  return (
    <ConductorModelGuideCard
      style={guideStyle(right, menuWidth)}
      onPrimary={() => {
        useFeatureGuideStore.getState().close(GUIDE, true)
        onOpenSettings()
        openSpaceSettings(record)
      }}
      onClose={() => useFeatureGuideStore.getState().close(GUIDE, false)}
    />
  )
}

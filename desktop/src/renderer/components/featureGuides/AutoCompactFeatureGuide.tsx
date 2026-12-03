import { useEffect, useState, type CSSProperties } from 'react'
import { useT } from '../../contexts/LocaleContext'
import { useConfig, readConfigValue } from '../../stores/configStore'
import { useConversationStore } from '../../stores/conversationStore'
import { useFeatureGuideStore } from '../../stores/featureGuideStore'
import { useThreadStore } from '../../stores/threadStore'
import { useToastStore } from '../../stores/toastStore'
import { formatCompactCount } from '../../utils/formatCompactCount'
import { RECOMMENDED_WINDOW_TOKENS } from '../conversation/summary/autoCompactWindow'
import { setThreadAutoCompactWindow } from '../conversation/summary/threadAutoCompactWindow'
import { FeatureGuideCapture, FeatureGuideCoachmark, FeatureGuideMedia } from './FeatureGuide'
import pickerDark from '../../assets/featureGuides/auto-compact-dark.webp'
import pickerLight from '../../assets/featureGuides/auto-compact-light.webp'

const MEDIA = { light: pickerLight, dark: pickerDark }
const GUIDE_STYLE: CSSProperties = { right: 0, bottom: 'calc(100% + 10px)', zIndex: 20 }
const MAX_AUTO_TOKENS = 1_000_000
const MIN_USED_TOKENS = 200_000
const MAX_USED_TOKENS = 300_000
let eligibleMounts = 0

export function AutoCompactGuideCard({ onUse, onClose, saving = false, style }: { onUse: () => void; onClose: () => void; saving?: boolean; style?: CSSProperties }): JSX.Element {
  const t = useT()
  const size = formatCompactCount(RECOMMENDED_WINDOW_TOKENS)
  return (
    <FeatureGuideCoachmark
      style={style}
      media={(
        <FeatureGuideMedia focus="50% 40%" height={168}>
          <FeatureGuideCapture source={MEDIA} style={{ left: 'calc(50% - 90px)', top: 18, width: 180 }} />
        </FeatureGuideMedia>
      )}
      title={t('featureGuides.autoCompact.title')}
      body={t('featureGuides.autoCompact.body', { size })}
      primaryLabel={t('featureGuides.autoCompact.action', { size })}
      primaryBusy={saving}
      onPrimary={onUse}
      onClose={onClose}
    />
  )
}

/** Offers 400K beside the context ring once a chat on a large Auto window has grown, between turns only. */
export function AutoCompactFeatureGuide({ running }: { running: boolean }): JSX.Element | null {
  const t = useT()
  const thread = useThreadStore((state) => state.activeThread)
  const usage = useConversationStore((state) => state.contextUsage)
  const config = useConfig()
  const active = useFeatureGuideStore((state) => state.active === 'autoCompact')
  const [saving, setSaving] = useState(false)
  const auto = usage?.autoContextWindow ?? 0
  const eligible = !running
    && thread != null
    && (saving || thread.configuration?.autoCompactWindow == null)
    && config != null
    && readConfigValue(config, 'Compaction.AutoCompactWindow') == null
    && auto > RECOMMENDED_WINDOW_TOKENS && auto <= MAX_AUTO_TOKENS
    && usage != null && usage.tokens >= MIN_USED_TOKENS && usage.tokens <= MAX_USED_TOKENS

  useEffect(() => {
    if (!eligible) return
    eligibleMounts += 1
    useFeatureGuideStore.getState().request('autoCompact')
    return () => {
      eligibleMounts -= 1
      queueMicrotask(() => {
        const state = useFeatureGuideStore.getState()
        if (eligibleMounts === 0 && state.active === 'autoCompact') state.close('autoCompact', false)
      })
    }
  }, [eligible])

  if (!active || !eligible || thread == null) return null
  const threadId = thread.id
  const use = async (): Promise<void> => {
    if (saving) return
    setSaving(true)
    try {
      await setThreadAutoCompactWindow(threadId, RECOMMENDED_WINDOW_TOKENS)
    } catch (error) {
      useToastStore.getState().addToast(t('summary.context.windowFailed', { error: error instanceof Error ? error.message : String(error) }), 'error')
      return
    } finally {
      setSaving(false)
    }
    useToastStore.getState().showToast({
      message: t('featureGuides.autoCompact.done', { size: formatCompactCount(RECOMMENDED_WINDOW_TOKENS) }),
      type: 'success',
      duration: 8000,
      action: {
        label: t('common.undo'),
        onClick: () => { void setThreadAutoCompactWindow(threadId, null).catch(() => {}) }
      }
    })
  }
  return (
    <AutoCompactGuideCard
      style={GUIDE_STYLE}
      saving={saving}
      onUse={() => { void use() }}
      onClose={() => useFeatureGuideStore.getState().close('autoCompact', false)}
    />
  )
}

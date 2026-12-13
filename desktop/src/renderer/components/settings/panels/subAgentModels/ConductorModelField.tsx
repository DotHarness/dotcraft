import { useEffect, useState, type JSX } from 'react'
import type { ModelSelection } from '../../../../../shared/modelPreference'
import { withConductorModel } from '../../../../../shared/ownedThreads'
import { useT } from '../../../../contexts/LocaleContext'
import { useFeatureGuideStore } from '../../../../stores/featureGuideStore'
import { useThreadStore } from '../../../../stores/threadStore'
import { addToast } from '../../../../stores/toastStore'
import { refreshThreadContextUsage } from '../../../../utils/threadContextUsage'
import { isConductorThread } from '../../../conductor/conductorThread'
import { DefaultModelField, type DefaultModelFieldProps } from './DefaultModelField'

export function ConductorModelField(props: DefaultModelFieldProps): JSX.Element {
  const t = useT()
  const [current, setCurrent] = useState<ModelSelection | null>()
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    let mounted = true
    void window.api.settings.get().then((settings) => {
      if (mounted) setCurrent(settings.conductorModel ?? null)
    }).catch((error) => {
      if (mounted) addToast(t('settings.llm.conductorModelError', { error: String(error) }), 'error')
    })
    return () => { mounted = false }
  }, [t])

  async function persist(next: ModelSelection | null): Promise<void> {
    setSaving(true)
    try {
      await window.api.settings.set({ conductorModel: next })
      setCurrent(next)
      if (next) useFeatureGuideStore.getState().settle('conductorModel')
      const { activeThread, setActiveThread } = useThreadStore.getState()
      if (activeThread && isConductorThread(activeThread.id)) {
        const configuration = withConductorModel(activeThread.configuration ?? {}, next)
        setActiveThread({ ...activeThread, configuration })
        void refreshThreadContextUsage(activeThread.id).catch(() => {})
      }
    } catch (error) {
      addToast(t('settings.llm.conductorModelError', { error: String(error) }), 'error')
    } finally {
      setSaving(false)
    }
  }

  return (
    <DefaultModelField
      {...props}
      kind="conductor"
      disabled={props.disabled || saving || current === undefined}
      current={current ?? null}
      persist={persist}
    />
  )
}

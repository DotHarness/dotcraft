import { useState, type JSX } from 'react'
import type { ModelSelection } from '../../../../../shared/modelPreference'
import { withConductorModel } from '../../../../../shared/ownedThreads'
import { useT } from '../../../../contexts/LocaleContext'
import { useConductorModelStore } from '../../../../stores/conductorModelStore'
import { useFeatureGuideStore } from '../../../../stores/featureGuideStore'
import { useThreadStore } from '../../../../stores/threadStore'
import { addToast } from '../../../../stores/toastStore'
import { refreshThreadContextUsage } from '../../../../utils/threadContextUsage'
import { isConductorThread } from '../../../conductor/conductorThread'
import { DefaultModelField, type DefaultModelFieldProps } from './DefaultModelField'

export function ConductorModelField(props: DefaultModelFieldProps): JSX.Element {
  const t = useT()
  const current = useConductorModelStore((state) => state.model)
  const save = useConductorModelStore((state) => state.save)
  const [saving, setSaving] = useState(false)

  async function persist(next: ModelSelection | null): Promise<void> {
    setSaving(true)
    try {
      await save(next)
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
      disabled={props.disabled || saving}
      current={current}
      persist={persist}
    />
  )
}

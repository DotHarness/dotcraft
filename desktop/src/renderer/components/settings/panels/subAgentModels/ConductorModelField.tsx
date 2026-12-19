import { useState, type JSX } from 'react'
import type { ModelSelection } from '../../../../../shared/modelPreference'
import { withConductorModel } from '../../../../../shared/ownedThreads'
import { useT } from '../../../../contexts/LocaleContext'
import { useConductorModelStore } from '../../../../stores/conductorModelStore'
import { useFeatureGuideStore } from '../../../../stores/featureGuideStore'
import { useThreadStore } from '../../../../stores/threadStore'
import { addToast } from '../../../../stores/toastStore'
import { refreshThreadContextUsage } from '../../../../utils/threadContextUsage'
import { findConductorByThread } from '../../../conductor/conductorThread'
import { DefaultModelField, type DefaultModelFieldProps } from './DefaultModelField'

export function syncActiveConductorModel(threadId: string, selection: ModelSelection | null): void {
  const { activeThread, setActiveThread } = useThreadStore.getState()
  if (activeThread?.id !== threadId) return
  const configuration = withConductorModel(activeThread.configuration ?? {}, selection)
  setActiveThread({ ...activeThread, configuration })
  void refreshThreadContextUsage(threadId).catch(() => {})
}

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
      const conductor = findConductorByThread(useThreadStore.getState().activeThreadId)
      if (conductor && !conductor.scope?.conductorModel) syncActiveConductorModel(conductor.threadId, next)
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

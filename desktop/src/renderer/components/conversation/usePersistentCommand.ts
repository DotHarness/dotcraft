import { useCallback, useMemo, useState } from 'react'
import type { ModelCatalogItem } from '../../stores/modelCatalogStore'
import { useComposerPreferencesStore } from '../../stores/composerPreferencesStore'
import { findPersistentModels } from './persistentSlashCommand'

interface PersistentCommandOptions {
  available: boolean
  modelCatalog: readonly ModelCatalogItem[]
  modelName: string
  selectPersistent: () => void
  selectModelWithPersistent: (model: string) => void
}

export function usePersistentCommand({
  available,
  modelCatalog,
  modelName,
  selectPersistent,
  selectModelWithPersistent
}: PersistentCommandOptions) {
  const [pickerOpen, setPickerOpen] = useState(false)
  const enabled = useComposerPreferencesStore((s) => s.visibleReasoningEfforts.includes('persistent')) && available
  const models = useMemo(() => findPersistentModels(modelCatalog), [modelCatalog])

  const activate = useCallback((): void => {
    if (models.some((model) => model.id === modelName)) selectPersistent()
    else setPickerOpen(true)
  }, [modelName, models, selectPersistent])

  const pick = useCallback((model: string): void => {
    setPickerOpen(false)
    selectModelWithPersistent(model)
  }, [selectModelWithPersistent])

  const closePicker = useCallback((): void => setPickerOpen(false), [])

  return { enabled, replacesGoal: enabled && models.length > 0, models, pickerOpen, activate, pick, closePicker }
}

import { useCallback } from 'react'
import { useT } from '../../../contexts/LocaleContext'
import { useFileEditorStore } from '../../../stores/fileEditorStore'
import { useConfirmDialog } from '../../ui/ConfirmDialog'

export function useReleaseFileEditor(): (tabId: string) => Promise<boolean> {
  const t = useT()
  const confirm = useConfirmDialog()
  return useCallback(async (tabId) => {
    if (!await useFileEditorStore.getState().save(tabId)) {
      const discard = await confirm({
        title: t('viewer.discardChangesTitle'),
        message: t('viewer.discardChangesMessage'),
        cancelLabel: t('viewer.continueViewing'),
        confirmLabel: t('viewer.discardChanges'),
        danger: true
      })
      if (!discard) return false
    }
    useFileEditorStore.getState().discard(tabId)
    return true
  }, [confirm, t])
}

import type { ConfigEdit } from '@dotcraft/sdk/contracts'
import { useState } from 'react'
import type { AppServerRejection } from '../../../../shared/appServerError'
import { useT } from '../../../contexts/LocaleContext'
import { addToast, showToast } from '../../../stores/toastStore'
import { errorMessage, type MemoryClient } from '../data/client'
import type { PolicyLayer } from './policy'

type PolicyWriteOutcome = 'saved' | 'conflict' | 'failed'

export function usePolicyWrite(client: MemoryClient, onChanged: () => void): {
  busy: boolean
  write(layer: PolicyLayer | undefined, edits: ConfigEdit[]): Promise<PolicyWriteOutcome>
} {
  const t = useT()
  const [busy, setBusy] = useState(false)
  const write = async (layer: PolicyLayer | undefined, edits: ConfigEdit[]): Promise<PolicyWriteOutcome> => {
    setBusy(true)
    try {
      const result = await client.request('config/batchWrite', {
        edits,
        ...(layer ? { filePath: layer.file, expectedVersion: layer.version } : {})
      }, 20_000)
      if (result.status === 'okOverridden') addToast(t('memory.policy.overridden'), 'warning')
      onChanged()
      return 'saved'
    } catch (error) {
      if ((error as AppServerRejection).data?.configWriteErrorCode !== 'configVersionConflict') {
        showToast({ type: 'error', message: t('memory.policy.saveFailed'), description: errorMessage(error) })
        return 'failed'
      }
      addToast(t('memory.policy.layerChanged'), 'error')
      onChanged()
      return 'conflict'
    } finally {
      setBusy(false)
    }
  }
  return { busy, write }
}

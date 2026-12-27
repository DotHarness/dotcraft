import type { DesktopPluginModelService } from '@dotcraft/plugin'
import type { ModelServiceResult } from '../../shared/modelService'
import { useProvidersStore } from '../stores/providersStore'
import type { DesktopPluginCleanupScope } from './desktopPluginHost'

function connectionOf(result: ModelServiceResult) {
  if (result.kind === 'error') throw Object.assign(new Error(result.errorMessage), { code: result.errorCode })
  return result.connection
}

export function createDesktopPluginModelService(scope: DesktopPluginCleanupScope): DesktopPluginModelService {
  const requireActive = (): void => {
    if (!scope.active) throw new Error('Desktop extension is not active.')
  }
  return {
    async get() {
      requireActive()
      return connectionOf(await window.api.modelService.get())
    },
    async connect({ id, displayName = '', endpoint, token, replace }) {
      requireActive()
      const connection = connectionOf(await window.api.modelService.connect({ id, displayName, endpoint, token, replace }))
      void useProvidersStore.getState().reload()
      return connection!
    },
    async disconnect(id) {
      requireActive()
      connectionOf(await window.api.modelService.disconnect(id))
      void useProvidersStore.getState().reload()
    }
  }
}

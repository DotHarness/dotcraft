import type { ClientRequestMethods } from '@dotcraft/sdk/contracts'
import type { AppServerRejection } from '../../../../shared/appServerError'

export interface MemoryClient {
  request<M extends keyof ClientRequestMethods>(
    method: M,
    params: ClientRequestMethods[M]['params'],
    timeoutMs?: number
  ): Promise<ClientRequestMethods[M]['result']>
}

export function errorMessage(error: unknown): string {
  const { data, message } = error as AppServerRejection
  return data?.fallbackText ?? message
}

import type { JsonValue } from '@dotcraft/sdk/contracts'
import { modelServiceId, type ModelServiceState } from '../../../shared/modelService'
import { requestWorkspaceResource, type WorkspaceResourceScope } from '../../stores/workspaceResourceScope'
import { readModelServiceInfo, type ModelServiceInfo } from '../../utils/modelServiceInfo'

export interface ModelServiceDraft {
  endpoint: string
  /** Null keeps the saved credential. */
  token: string | null
  displayName: string
}

const KEY_PATH = 'ModelService'
const TIMEOUT_MS = 30_000

async function write(
  scope: WorkspaceResourceScope,
  value: Record<string, JsonValue> | null,
  mergeStrategy: 'replace' | 'upsert'
): Promise<void> {
  await requestWorkspaceResource(scope, 'config/batchWrite', { edits: [{ keyPath: KEY_PATH, value, mergeStrategy }] }, TIMEOUT_MS)
}

/** Keeps a new connection only when the service accepts it. An edit is kept either way. */
export async function saveModelService(
  scope: WorkspaceResourceScope,
  saved: ModelServiceInfo | null,
  draft: ModelServiceDraft
): Promise<ModelServiceState> {
  const endpoint = draft.endpoint.trim()
  const displayName = draft.displayName.trim()
  if (saved) {
    await write(scope, {
      ...(endpoint === saved.endpoint ? {} : { Endpoint: endpoint }),
      DisplayName: displayName || null,
      ...(draft.token === null ? {} : { Token: draft.token.trim() })
    }, 'upsert')
    return readState(scope)
  }
  await write(scope, {
    Id: modelServiceId(endpoint),
    ...(displayName ? { DisplayName: displayName } : {}),
    Endpoint: endpoint,
    Token: draft.token?.trim() ?? ''
  }, 'replace')
  let state: ModelServiceState | null = null
  try {
    state = await readState(scope)
    return state
  } finally {
    if (state !== 'connected') await removeModelService(scope)
  }
}

export async function removeModelService(scope: WorkspaceResourceScope): Promise<void> {
  await write(scope, null, 'replace')
}

async function readState(scope: WorkspaceResourceScope): Promise<ModelServiceState> {
  const result = await requestWorkspaceResource(scope, 'provider/list', {}, TIMEOUT_MS)
  return readModelServiceInfo(result)?.state ?? 'unavailable'
}

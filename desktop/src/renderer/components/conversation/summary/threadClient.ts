import type { WorkflowRunClient } from '../../../stores/workflowRunCache'

export interface AcquiredThreadClient {
  readonly client: WorkflowRunClient
  readonly owned: boolean
  readonly scope: string
  dispose(): void
}

export function resolveThreadScope(appServer: WorkflowRunClient, threadId: string): string {
  const owned = appServer.forThread?.(threadId)
  if (owned) {
    const scope = owned.connectionKey()
    owned.dispose()
    if (scope !== '') return scope
  }
  return appServer.connectionKey(threadId)
}

export function acquireThreadClient(appServer: WorkflowRunClient, threadId: string): AcquiredThreadClient {
  const owned = appServer.forThread?.(threadId)
  const ownedScope = owned?.connectionKey() ?? ''
  if (owned && ownedScope !== '') {
    return {
      client: owned,
      owned: true,
      scope: ownedScope,
      dispose: () => owned.dispose()
    }
  }
  owned?.dispose()
  return {
    client: appServer,
    owned: false,
    scope: appServer.connectionKey(threadId),
    dispose: () => undefined
  }
}

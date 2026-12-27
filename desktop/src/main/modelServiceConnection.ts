import type {
  ModelServiceConnectRequest,
  ModelServiceErrorCode,
  ModelServiceResult,
  ModelServiceState
} from '../shared/modelService'
import type { WorkspaceSetupProviderSummary } from '../shared/workspaceSetup'
import type { AppSettings } from './settings'
import { runDesktopBackend } from './workspaceSetup'

const TIMEOUT_MS = 30_000

export type ModelServiceBackend = (args: string[], stdin?: string) => Promise<unknown>

function backendFor(settings: AppSettings): ModelServiceBackend {
  return (args, stdin) => runDesktopBackend(settings, args, stdin, TIMEOUT_MS)
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function parseResult(value: unknown): ModelServiceResult {
  const result = (value ?? {}) as Record<string, unknown>
  if (result.kind !== 'success') {
    return {
      kind: 'error',
      errorCode: (text(result.errorCode) || 'unavailable') as ModelServiceErrorCode,
      errorMessage: text(result.errorMessage) || 'The model service request failed.'
    }
  }
  const connection = result.connection as Record<string, unknown> | undefined
  return {
    kind: 'success',
    connection: connection
      ? {
          id: text(connection.id),
          displayName: text(connection.displayName),
          endpoint: text(connection.endpoint),
          state: text(connection.state) as ModelServiceState
        }
      : null,
    providers: Array.isArray(result.providers) ? result.providers as WorkspaceSetupProviderSummary[] : []
  }
}

export async function getModelService(settings: AppSettings, run = backendFor(settings)): Promise<ModelServiceResult> {
  return parseResult(await run(['model-connection', 'get']))
}

/** The credential travels through standard input because process arguments are visible to other programs. */
export async function connectModelService(
  settings: AppSettings,
  request: ModelServiceConnectRequest,
  run = backendFor(settings)
): Promise<ModelServiceResult> {
  const { id, displayName, endpoint, token, replace } = request
  return parseResult(await run(
    ['model-connection', 'connect'],
    JSON.stringify({ id, displayName, endpoint, token, replace: replace === true })
  ))
}

export async function disconnectModelService(
  settings: AppSettings,
  id: string,
  run = backendFor(settings)
): Promise<ModelServiceResult> {
  return parseResult(await run(['model-connection', 'disconnect', '--', id]))
}

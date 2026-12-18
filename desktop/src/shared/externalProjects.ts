export interface ExternalProjectRegistration {
  pluginId: string
  id: string
  name: string
  endpoint: string
  token?: string
  displayPath?: string
  identityWorkspacePath?: string
}

export interface ValidatedExternalEndpoint {
  safeEndpoint: string
  connectUrl: string
  tokenPresent: boolean
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]'])

export function isLoopbackHostname(hostname: string): boolean {
  return LOOPBACK_HOSTS.has(hostname.trim().toLowerCase())
}

export function externalProjectId(pluginId: string, id: string): string {
  return `remote:plugin:${encodeURIComponent(pluginId.trim())}:${encodeURIComponent(id.trim())}`
}

export function validateExternalAppServerEndpoint(
  endpointRaw: string,
  tokenRaw?: string
): ValidatedExternalEndpoint {
  const trimmed = endpointRaw?.trim() ?? ''
  if (!trimmed) {
    throw new Error('External AppServer WebSocket URL is required.')
  }

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new Error('External AppServer WebSocket URL is invalid.')
  }

  if (parsed.protocol !== 'wss:' && parsed.protocol !== 'ws:') {
    throw new Error('External AppServer URL must use wss:// (or ws:// for loopback hosts).')
  }

  if (parsed.protocol === 'ws:' && !isLoopbackHostname(parsed.hostname)) {
    throw new Error('Non-loopback external AppServer endpoints must use wss://.')
  }

  const tokenKeys = [...parsed.searchParams.keys()].filter((key) => key.toLowerCase() === 'token')
  const embeddedToken = tokenKeys.length > 0 ? parsed.searchParams.get(tokenKeys[0])?.trim() || undefined : undefined
  const explicitToken = tokenRaw?.trim() || undefined
  const effectiveToken = explicitToken ?? embeddedToken

  const safeUrl = new URL(parsed.toString())
  for (const key of tokenKeys) safeUrl.searchParams.delete(key)

  const connectUrl = new URL(safeUrl.toString())
  safeUrl.username = ''
  safeUrl.password = ''
  if (effectiveToken) {
    connectUrl.searchParams.set('token', effectiveToken)
  }

  return {
    safeEndpoint: safeUrl.toString(),
    connectUrl: connectUrl.toString(),
    tokenPresent: Boolean(effectiveToken)
  }
}

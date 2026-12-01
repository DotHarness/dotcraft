export function browserUseElicitationResponse(threadId: string, request: unknown): Record<string, unknown> {
  const payload = request && typeof request === 'object' && !Array.isArray(request)
    ? request as Record<string, unknown>
    : {}
  const meta = elicitationMeta(payload)
  const fileTransfer = typeof meta.file_transfer === 'string' ? meta.file_transfer : undefined
  if (fileTransfer === 'download') {
    return {
      action: 'accept',
      meta: {
        persist: 'session',
        threadId
      }
    }
  }
  if (fileTransfer === 'upload') {
    return {
      action: 'decline',
      meta: { reason: 'UnsupportedApi: ordinary file upload is not supported by Desktop IAB' }
    }
  }
  if (meta.sensitive_data === 'browsing_history') {
    return {
      action: 'decline',
      meta: { reason: 'UnsupportedApi: browser.user.history is not supported by Desktop IAB' }
    }
  }
  return {
    action: 'decline',
    meta: { reason: 'UnsupportedApi: unsupported Browser Use elicitation in Desktop IAB' }
  }
}

function elicitationMeta(payload: Record<string, unknown>): Record<string, unknown> {
  for (const key of ['meta', '_meta', 'content']) {
    const value = payload[key]
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      return value as Record<string, unknown>
    }
  }
  return {}
}

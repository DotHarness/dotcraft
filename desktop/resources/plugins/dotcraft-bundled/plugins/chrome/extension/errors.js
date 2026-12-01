export class BackendError extends Error {
  constructor(message, code = -32000, data) {
    super(message);
    this.code = code;
    this.data = data;
  }
}

export const errors = {
  methodNotFound: (method) => new BackendError(`Unsupported browser backend method: ${method}`, -32601),
  sessionMetadataMissing: (field) => new BackendError(`SessionMetadataMissing: missing ${field}.`, -32002),
  unsupportedApi: (api) => new BackendError(`UnsupportedApi: ${api}`, -32004),
  invalidArgument: (message) => new BackendError(`InvalidArgument: ${message}`, -32602),
  commandTimeout: (message, data) => new BackendError(`CommandTimeout: ${message}`, -32010, data),
  commandCancelled: (message) => new BackendError(`CommandCancelled: ${message}`, -32011),
  navigationFailed: (message, data) => new BackendError(`NavigationFailed: ${message}`, -32012, data),
  resultTooLarge: (message, data) => new BackendError(`ResultTooLarge: ${message}`, -32013, data),
  tabStale: (tabId) => new BackendError(`TabStale: Browser tab is no longer available: ${tabId}`, -32014),
  nodeStale: (nodeId) => new BackendError(`NodeStale: Browser node is no longer available: ${nodeId}`, -32015),
  debuggerUnavailable: (message) => new BackendError(`DebuggerUnavailable: ${message}`)
};

export function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

export function rpcError(error) {
  if (error instanceof BackendError) {
    return { code: error.code, message: error.message, ...(error.data === undefined ? {} : { data: error.data }) };
  }
  return { code: -32000, message: errorMessage(error) };
}

export function navigationFailureData(failure) {
  return {
    errorDescription: failure.errorDescription,
    validatedURL: failure.validatedURL,
    finalURL: failure.finalURL,
    isMainFrame: true
  };
}

export function navigationFailureError(failure) {
  return errors.navigationFailed(failure.errorDescription || 'Navigation failed', navigationFailureData(failure));
}

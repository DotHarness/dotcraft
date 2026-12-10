import { protocol } from 'electron'
import {
  MCP_APP_MAX_BRIDGE_MESSAGE_BYTES,
  MCP_APP_MAX_RESOURCE_BYTES,
  MCP_APP_SANDBOX_BRIDGE_VIOLATION_METHOD,
  MCP_APP_SANDBOX_PROXY_READY_METHOD,
  MCP_APP_SANDBOX_PROXY_URL,
  VISUALIZATION_DOWNLOAD_METHOD,
  VISUALIZATION_MAX_DOCUMENT_BYTES,
  VISUALIZATION_MAX_DOWNLOAD_MESSAGE_BYTES,
  VISUALIZATION_SANDBOX_RESOURCE_READY_METHOD,
  MCP_APP_SANDBOX_RESOURCE_READY_METHOD,
  MCP_APP_SANDBOX_SCHEME
} from '../shared/mcpAppSandbox'

let defaultProtocolHandlerInstalled = false

export const MCP_APP_SANDBOX_PROXY_HTML = `<!doctype html><html><head><meta charset="utf-8"><meta name="color-scheme" content="light dark"></head><body style="margin:0;background:transparent"><script>
(() => {
  let inner = null;
  const colorSchemeMeta = document.querySelector('meta[name="color-scheme"]');
  const applyColorScheme = (theme) => {
    if (theme !== 'light' && theme !== 'dark') return;
    colorSchemeMeta.content = theme;
    document.documentElement.style.colorScheme = theme;
    if (inner) inner.style.colorScheme = theme;
  };
  const maxBytes = ${MCP_APP_MAX_BRIDGE_MESSAGE_BYTES};
  const maxResourceBytes = ${MCP_APP_MAX_RESOURCE_BYTES};
  const maxVisualizationDocumentBytes = ${VISUALIZATION_MAX_DOCUMENT_BYTES};
  const maxVisualizationDownloadBytes = ${VISUALIZATION_MAX_DOWNLOAD_MESSAGE_BYTES};
  const visualizationDownloadMethod = ${JSON.stringify(VISUALIZATION_DOWNLOAD_METHOD)};
  const resourceReadyMethod = ${JSON.stringify(MCP_APP_SANDBOX_RESOURCE_READY_METHOD)};
  const visualizationResourceReadyMethod = ${JSON.stringify(VISUALIZATION_SANDBOX_RESOURCE_READY_METHOD)};
  const byteLength = (value) => new TextEncoder().encode(value).byteLength;
  const withinLimit = (message, limit = maxBytes) => {
    try {
      const json = JSON.stringify(message);
      return json !== undefined && byteLength(json) <= limit;
    }
    catch { return false; }
  };
  const resourceBootstrapWithinLimit = (message) => {
    if (!message || typeof message !== 'object' || (message.method !== resourceReadyMethod && message.method !== visualizationResourceReadyMethod)) return false;
    const params = message.params;
    if (!params || typeof params !== 'object' || typeof params.html !== 'string') return false;
    const limit = message.method === visualizationResourceReadyMethod ? maxVisualizationDocumentBytes : maxResourceBytes;
    if (byteLength(params.html) > limit) return false;
    return withinLimit({ ...message, params: { ...params, html: '' } });
  };
  const violate = () => {
    if (inner) inner.remove();
    inner = null;
    window.parent.postMessage({ jsonrpc: '2.0', method: ${JSON.stringify(MCP_APP_SANDBOX_BRIDGE_VIOLATION_METHOD)}, params: {} }, '*');
  };
  const forward = (message, ports) => {
    if (!withinLimit(message)) { violate(); return; }
    if (inner && inner.contentWindow) inner.contentWindow.postMessage(message, '*', Array.from(ports || []));
  };
  window.addEventListener('message', (event) => {
    if (event.source === window.parent) {
      const message = event.data;
      if (message && (message.method === resourceReadyMethod || message.method === visualizationResourceReadyMethod)) {
        if (!resourceBootstrapWithinLimit(message)) { violate(); return; }
        const params = message.params || {};
        inner = document.createElement('iframe');
        inner.setAttribute('sandbox', 'allow-scripts');
        inner.setAttribute('referrerpolicy', 'no-referrer');
        inner.style.cssText = 'display:block;width:100%;height:100vh;border:0;background:transparent';
        applyColorScheme(params.theme);
        inner.srcdoc = String(params.html || '');
        document.body.replaceChildren(inner);
        return;
      }
      if (!withinLimit(message)) { violate(); return; }
      if (message && message.method === 'visualization/theme') applyColorScheme(message.params && message.params.theme);
      forward(message, event.ports);
      return;
    }
    if (inner && event.source === inner.contentWindow) {
      const limit = event.data && event.data.method === visualizationDownloadMethod ? maxVisualizationDownloadBytes : maxBytes;
      if (!withinLimit(event.data, limit)) { violate(); return; }
      window.parent.postMessage(event.data, '*');
    }
  });
  window.parent.postMessage({ jsonrpc: '2.0', method: ${JSON.stringify(MCP_APP_SANDBOX_PROXY_READY_METHOD)}, params: {} }, '*');
})();
</script></body></html>`

export function registerMcpAppSandboxScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: MCP_APP_SANDBOX_SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: false,
        bypassCSP: false,
        stream: false,
        corsEnabled: false
      }
    }
  ])
}

export function installMcpAppSandboxProtocolHandler(): void {
  if (defaultProtocolHandlerInstalled) return
  defaultProtocolHandlerInstalled = true
  protocol.handle(MCP_APP_SANDBOX_SCHEME, handleMcpAppSandboxRequest)
}

export async function handleMcpAppSandboxRequest(request: Request): Promise<Response> {
  if (request.url !== MCP_APP_SANDBOX_PROXY_URL) {
    return new Response(null, { status: 404 })
  }
  // Do not add a CSP header here. A proxy CSP would also constrain the inner srcdoc and could
  // silently override the narrower, per-App policy injected by buildMcpAppDocument.
  return new Response(MCP_APP_SANDBOX_PROXY_HTML, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store'
    }
  })
}

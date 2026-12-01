import { createCdp } from './cdp.js';
import { errors, navigationFailureData, rpcError } from './errors.js';
import { browserFamily, loadExtensionInstanceId } from './identity.js';
import { createOverlayControl } from './overlay-control.js';
import { createTabGroups } from './sessions.js';
import { createTabs } from './tabs.js';

const MAX_RESULT_BYTES = 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_TIMEOUT_MS = 120_000;
const UNSUPPORTED_DOCS = ['browser.user.history', 'ordinaryDownloads', 'fileUpload', 'fileChooser', 'tab_content_export'];
const SUPPORTED_DOCS = ['tabs', 'browserCapabilities', 'basicNavigation', 'cdp', 'playwrightCommonSubset', 'domCua', 'pageAssets', 'webmcp'];
const NOTES = [
  'pageAssets.bundle is supported through Desktop file-transfer approval and temp output.',
  'Text and JSON browser results are capped at 1MB; screenshots are exempt.'
];

function objectParam(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
}

function stringParam(params, key) {
  const value = params[key];
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function commandTimeoutMs(params) {
  const numeric = Number(params.timeoutMs);
  const requested = Number.isFinite(numeric) && numeric > 0 ? numeric : DEFAULT_TIMEOUT_MS;
  return Math.max(1, Math.min(Math.floor(requested), MAX_TIMEOUT_MS));
}

function raceAbort(pending, signal) {
  pending.catch(() => {});
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    if (signal.aborted) onAbort();
    signal.addEventListener('abort', onAbort, { once: true });
    pending.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

function assertWithinLimit(method, params, result) {
  if (method === 'executeCdp' && stringParam(params, 'method') === 'Page.captureScreenshot') return;
  const byteLength = new TextEncoder().encode(JSON.stringify(result) ?? '').byteLength;
  if (byteLength > MAX_RESULT_BYTES) {
    throw errors.resultTooLarge(`${method} result exceeded ${MAX_RESULT_BYTES} bytes.`, { byteLength, maxBytes: MAX_RESULT_BYTES });
  }
}

export function createBackend({ chrome, send, userAgent }) {
  const identity = browserFamily(userAgent);
  const ctx = { chrome, send, records: new Map(), sessions: new Map(), familyName: identity.name };
  ctx.overlay = createOverlayControl(chrome);
  ctx.groups = createTabGroups(chrome);
  ctx.cdp = createCdp(ctx);
  ctx.tabs = createTabs(ctx);
  const { tabs, cdp } = ctx;
  const connections = new Map();
  let instanceId = null;

  async function info() {
    instanceId ??= loadExtensionInstanceId(chrome.storage.local);
    return {
      id: identity.family,
      type: 'extension',
      family: identity.family,
      name: identity.name,
      version: chrome.runtime.getManifest().version,
      supportsTypedFinalize: true,
      maxBrowserResultBytes: MAX_RESULT_BYTES,
      capabilities: {
        browser: [{ id: 'viewport', description: `Set or reset the ${identity.name} tab viewport size.`, docs: 'docs/capabilities/browser/viewport.md' }],
        tab: [{
          id: 'pageAssets',
          description: 'Inventory and bundle file assets observed in the current rendered page state.',
          docs: 'docs/capabilities/tab/pageAssets.md'
        }],
        docs: { supported: [...SUPPORTED_DOCS], unsupported: [...UNSUPPORTED_DOCS], notes: [...NOTES] }
      },
      metadata: { extensionInstanceId: await instanceId }
    };
  }

  async function tabState(record) {
    const tab = await tabs.snapshot(record);
    return {
      url: tab.url || 'about:blank',
      title: tab.title,
      loading: tab.loading,
      navigationFailure: record.navigationFailure ? navigationFailureData(record.navigationFailure) : null
    };
  }

  async function executeUnhandledCommand(session, params, command) {
    const type = stringParam(params, 'type');
    if (!type) throw errors.invalidArgument('executeUnhandledCommand requires a type.');
    const commandTab = () => tabs.requireTab(session, params.tab_id, 'tab_id');
    switch (type) {
      case 'tab_mark':
        return tabs.markTab(session, params);
      case 'browser_viewport_set':
        return await tabs.setViewport(session, params);
      case 'browser_viewport_reset':
        return await tabs.resetViewport(session);
      case 'tab_state':
        return await tabState(commandTab());
      case 'close_tab':
        await tabs.close(commandTab());
        return {};
      case 'navigate_tab_back':
      case 'navigate_tab_forward':
      case 'navigate_tab_reload': {
        const record = commandTab();
        tabs.markActive(record);
        record.subscribers.add(command.connection);
        if (type === 'navigate_tab_reload') return await cdp.reload(record, command);
        return await cdp.goHistory(record, command, type === 'navigate_tab_back' ? -1 : 1);
      }
      default:
        throw errors.unsupportedApi(`executeUnhandledCommand(${type})`);
    }
  }

  async function dispatch(method, params, command) {
    if (method === 'ping') return 'pong';
    if (method === 'getInfo') return await info();
    const sessionId = stringParam(params, 'session_id');
    if (!sessionId) throw errors.sessionMetadataMissing('session_id');
    const turnId = stringParam(params, 'turn_id');
    if (!turnId) throw errors.sessionMetadataMissing('turn_id');
    if (method === 'turnEnded') return await tabs.turnEnded(sessionId, turnId, params.isSubagent === true);
    const session = tabs.session(sessionId);
    if (params.is_subagent === true) session.isSubagent = true;
    session.recordUse(turnId);
    switch (method) {
      case 'getTabs':
        return await tabs.getTabs(session);
      case 'getUserTabs':
        return await tabs.getUserTabs(session);
      case 'getUserHistory':
        throw errors.unsupportedApi(`browser.user.history is not supported by ${identity.name}`);
      case 'claimUserTab':
        return await tabs.claimUserTab(session, params);
      case 'createTab':
        return await tabs.createTab(session, params, command);
      case 'finalizeTabs':
        return await tabs.finalizeTabs(session, params);
      case 'nameSession':
        return await tabs.nameSession(session, params);
      case 'attach': {
        const record = tabs.requireTab(session, params.tabId);
        record.subscribers.add(command.connection);
        await cdp.ensureAttached(record);
        return { ok: true, tabId: record.tabId };
      }
      case 'detach': {
        const record = tabs.requireTab(session, params.tabId);
        await cdp.detach(record);
        return { ok: true, tabId: record.tabId };
      }
      case 'attachTarget':
        return await cdp.attachTarget(tabs.requireTab(session, params.tabId), command,
          stringParam(params, 'targetId'));
      case 'detachTarget':
        return await cdp.detachTarget(tabs.requireTab(session, params.tabId), command,
          stringParam(params, 'targetId'));
      case 'executeCdp': {
        const target = objectParam(params.target) ?? {};
        return await cdp.executeCdp(tabs.requireTab(session, target.tabId), command, params, target);
      }
      case 'moveMouse': {
        const record = tabs.requireTab(session, params.tabId);
        const x = Number(params.x);
        const y = Number(params.y);
        if (!Number.isFinite(x) || !Number.isFinite(y)) throw errors.invalidArgument('moveMouse requires finite x and y coordinates.');
        tabs.markActive(record);
        await ctx.overlay.moveCursor(record.tabId, x, y, params.waitForArrival !== false);
        return { ok: true };
      }
      case 'executeUnhandledCommand':
        return await executeUnhandledCommand(session, params, command);
      default:
        throw errors.methodNotFound(method);
    }
  }

  async function handleRequest(connection, message) {
    const pending = connections.get(connection) ?? new Map();
    connections.set(connection, pending);
    const valid = objectParam(message) && typeof message.method === 'string';
    const hasId = valid && Object.prototype.hasOwnProperty.call(message, 'id');
    const reply = (payload) => {
      if (hasId && connections.get(connection) === pending) send({ connection, message: { jsonrpc: '2.0', id: message.id, ...payload } });
    };
    if (!valid) {
      send({ connection, message: { jsonrpc: '2.0', id: objectParam(message)?.id ?? null, error: { code: -32600, message: 'Invalid JSON-RPC request' } } });
      return;
    }
    const params = objectParam(message.params) ?? {};
    const controller = new AbortController();
    const key = Symbol(message.method);
    pending.set(key, controller);
    const timeoutMs = commandTimeoutMs(params);
    const timer = setTimeout(() => controller.abort(errors.commandTimeout(
      `Browser backend command ${message.method} timed out after ${timeoutMs}ms.`,
      { operation: message.method, ...(stringParam(params, 'method') ? { cdpMethod: stringParam(params, 'method') } : {}) }
    )), timeoutMs);
    try {
      const command = { connection, controller, signal: controller.signal };
      const result = await raceAbort(dispatch(message.method, params, command), controller.signal);
      assertWithinLimit(message.method, params, result);
      reply({ result: result ?? null });
    } catch (error) {
      reply({ error: rpcError(error) });
    } finally {
      clearTimeout(timer);
      pending.delete(key);
    }
  }

  function connectionClosed(connection) {
    const pending = connections.get(connection);
    connections.delete(connection);
    for (const controller of pending?.values() ?? []) {
      controller.abort(errors.commandCancelled('The browser backend connection closed.'));
    }
    for (const record of ctx.records.values()) record.subscribers.delete(connection);
  }

  chrome.debugger.onEvent.addListener((source, method, params) => cdp.handleEvent(source, method, params ?? {}));
  chrome.debugger.onDetach.addListener((source, reason) => cdp.handleDetach(source, reason));
  chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
    if (changeInfo.status !== 'complete') return;
    cdp.tabLoaded(tabId);
    if (ctx.overlay.isActive(tabId)) ctx.overlay.restore(tabId);
  });
  chrome.tabs.onRemoved.addListener((tabId) => {
    cdp.tabLoaded(tabId);
    tabs.tabRemoved(tabId);
  });

  return {
    handleNativeMessage(envelope) {
      if (typeof envelope?.connection !== 'number') return false;
      if (envelope.closed === true) connectionClosed(envelope.connection);
      else void handleRequest(envelope.connection, envelope.message);
      return true;
    },

    async reset() {
      for (const connection of [...connections.keys()]) connectionClosed(connection);
      await tabs.reset();
    }
  };
}

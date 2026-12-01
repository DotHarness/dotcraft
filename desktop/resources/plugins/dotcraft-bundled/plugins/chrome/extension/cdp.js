import { errors, errorMessage, navigationFailureData, navigationFailureError } from './errors.js';
import { isChromiumErrorPage, isRestrictedUrl, navigationUrl, tabUrl } from './urls.js';
import { createViewports } from './viewport.js';

const PROTOCOL_VERSION = '1.3';
const INPUT_METHODS = new Set(['Input.dispatchMouseEvent', 'Input.dispatchKeyEvent', 'Input.insertText']);
const FRAME_AUTO_ATTACH = { autoAttach: true, flatten: true, waitForDebuggerOnStart: false };
const LOAD_WAIT_MS = 30_000;
const DUPLICATE_FAILURE_MS = 250;
const DETACH_SETTLE_MS = 50;

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function stringParam(params, key) {
  const value = params?.[key];
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function isNodeStale(method, commandParams, message) {
  if (!method.startsWith('DOM.')) return false;
  if (commandParams.backendNodeId == null && commandParams.nodeId == null && commandParams.objectId == null) return false;
  return /no node with given id|could not find node|node.*not found|cannot find context with specified id/i.test(message);
}

export function createCdp(ctx) {
  const { chrome } = ctx;
  const loadWaiters = new Map();
  const viewports = createViewports((record, method, params) => send(record, method, params));

  async function getTab(tabId) {
    try {
      return await chrome.tabs.get(tabId);
    } catch {
      throw errors.tabStale(tabId);
    }
  }

  function emit(record, method, params, sessionId) {
    const source = sessionId ? { tabId: record.tabId, sessionId } : { tabId: record.tabId };
    for (const connection of record.subscribers) {
      ctx.send({ connection, message: { jsonrpc: '2.0', method: 'onCDPEvent', params: { source, method, params } } });
    }
  }

  async function attach(record) {
    const tab = await getTab(record.tabId);
    if (isRestrictedUrl(tabUrl(tab))) {
      throw errors.debuggerUnavailable('Extensions cannot control this page. Use a normal web page.');
    }
    try {
      await chrome.debugger.attach({ tabId: record.tabId }, PROTOCOL_VERSION);
    } catch (error) {
      const message = errorMessage(error);
      if (!message.includes('Another debugger') || !await reclaimOwnAttachment(record.tabId)) {
        throw errors.debuggerUnavailable(message.includes('Another debugger')
          ? 'Another debugger is attached to this tab. Close DevTools or other tools debugging it.'
          : message);
      }
    }
    record.attached = true;
    record.detachReason = null;
    record.targetSessions.clear();
    chrome.debugger.sendCommand({ tabId: record.tabId }, 'Target.setAutoAttach', FRAME_AUTO_ATTACH).catch(() => {});
    viewports.attached(record);
  }

  // An attachment left by an earlier service worker instance is ours exactly when this extension can detach it.
  async function reclaimOwnAttachment(tabId) {
    try {
      await chrome.debugger.detach({ tabId });
      await chrome.debugger.attach({ tabId }, PROTOCOL_VERSION);
      return true;
    } catch {
      return false;
    }
  }

  async function ensureAttached(record) {
    if (record.attached) return;
    record.attaching ??= attach(record).finally(() => { record.attaching = null; });
    await record.attaching;
  }

  async function detach(record, reason = 'detached') {
    record.targetSessions.clear();
    record.screencast = false;
    viewports.release(record);
    if (!record.attached) return;
    record.attached = false;
    emit(record, 'Inspector.detached', { reason });
    await chrome.debugger.detach({ tabId: record.tabId }).catch(() => {});
  }

  async function send(record, method, params = {}, sessionId) {
    await ensureAttached(record);
    const target = sessionId ? { tabId: record.tabId, sessionId } : { tabId: record.tabId };
    try {
      return await chrome.debugger.sendCommand(target, method, params) ?? {};
    } catch (error) {
      const message = errorMessage(error);
      if (!/not attached|detached/i.test(message)) throw error;
      await delay(DETACH_SETTLE_MS);
      if (record.detachReason === 'canceled_by_user') throw stoppedByUser();
      record.attached = false;
      throw errors.debuggerUnavailable(message);
    }
  }

  function stoppedByUser() {
    return errors.commandCancelled(`Browser control was stopped in ${ctx.familyName}.`);
  }

  // Captures exclude the overlay, and a background tab must be shown to paint.
  async function sendTopLevel(record, method, params) {
    const capture = method === 'Page.captureScreenshot';
    const startScreencast = method === 'Page.startScreencast' && !record.screencast;
    if (capture) {
      const tab = await getTab(record.tabId);
      if (tab.active !== true) await chrome.tabs.update(record.tabId, { active: true });
    }
    if (capture || startScreencast) await ctx.overlay.suppress(record.tabId, 1);
    if (startScreencast) record.screencast = true;
    try {
      return await send(record, method, params);
    } finally {
      if (capture) await ctx.overlay.suppress(record.tabId, -1);
      if (method === 'Page.stopScreencast' && record.screencast) {
        record.screencast = false;
        await ctx.overlay.suppress(record.tabId, -1);
      }
    }
  }

  async function queued(record, command, run) {
    const previous = record.queue;
    let release;
    const current = new Promise((resolve) => { release = resolve; });
    record.queue = previous.then(() => current);
    record.inflight.add(command.controller);
    const onAbort = () => release();
    command.signal.addEventListener('abort', onAbort, { once: true });
    try {
      await previous;
      command.signal.throwIfAborted();
      return await run();
    } finally {
      command.signal.removeEventListener('abort', onAbort);
      record.inflight.delete(command.controller);
      release();
    }
  }

  function recordFailure(record, failure) {
    const previous = record.navigationFailure;
    record.navigationFailure = { ...failure, timestamp: Date.now() };
    const duplicate = previous &&
      previous.errorDescription === failure.errorDescription &&
      previous.validatedURL === failure.validatedURL &&
      previous.finalURL === failure.finalURL &&
      Date.now() - previous.timestamp < DUPLICATE_FAILURE_MS;
    if (!duplicate) emit(record, 'Page.navigationBlocked', navigationFailureData(failure));
  }

  function throwIfFailed(record) {
    if (record.navigationFailure) throw navigationFailureError(record.navigationFailure);
    if (isChromiumErrorPage(record.frameUrl)) {
      const failure = { errorDescription: 'Chromium error page after navigation.', validatedURL: record.frameUrl, finalURL: record.frameUrl };
      recordFailure(record, failure);
      throw navigationFailureError(failure);
    }
  }

  async function navigate(record, rawUrl, commandParams = {}) {
    const url = navigationUrl(rawUrl);
    record.navigationFailure = null;
    const result = await send(record, 'Page.navigate', { ...commandParams, url });
    if (result.errorText) {
      const failure = { errorDescription: result.errorText, validatedURL: url, finalURL: tabUrl(await getTab(record.tabId)) };
      recordFailure(record, failure);
      throw navigationFailureError(failure);
    }
    return result;
  }

  function waitForLoad(record, signal) {
    return new Promise((resolve, reject) => {
      let timer;
      const waiters = loadWaiters.get(record.tabId) ?? new Set();
      loadWaiters.set(record.tabId, waiters);
      const finish = (error) => {
        clearTimeout(timer);
        waiters.delete(finish);
        if (waiters.size === 0 && loadWaiters.get(record.tabId) === waiters) loadWaiters.delete(record.tabId);
        signal.removeEventListener('abort', onAbort);
        if (error) reject(error);
        else resolve();
      };
      const onAbort = () => finish(signal.reason);
      waiters.add(finish);
      signal.addEventListener('abort', onAbort, { once: true });
      timer = setTimeout(() => finish(), LOAD_WAIT_MS);
      chrome.tabs.get(record.tabId).then((tab) => {
        if (tab.status === 'complete') finish();
      }, () => finish(errors.tabStale(record.tabId)));
    });
  }

  async function goHistory(record, command, offset) {
    const back = offset < 0;
    return await queued(record, command, async () => {
      await send(record, 'Page.enable');
      record.navigationFailure = null;
      const history = await send(record, 'Page.getNavigationHistory');
      const entry = history.entries?.[(history.currentIndex ?? -1) + offset];
      if (!entry) {
        throw errors.navigationFailed(`Cannot navigate ${back ? 'back' : 'forward'}: no ${back ? 'previous' : 'next'} page in history.`);
      }
      await send(record, 'Page.navigateToHistoryEntry', { entryId: entry.id });
      await waitForLoad(record, command.signal);
      throwIfFailed(record);
      return {};
    });
  }

  async function reload(record, command) {
    return await queued(record, command, async () => {
      await send(record, 'Page.enable');
      record.navigationFailure = null;
      await send(record, 'Page.reload');
      await waitForLoad(record, command.signal);
      throwIfFailed(record);
      return {};
    });
  }

  function targetSessionId(record, target) {
    const explicit = stringParam(target, 'sessionId');
    if (explicit) return explicit;
    const targetId = stringParam(target, 'targetId');
    if (!targetId) return undefined;
    const sessionId = record.targetSessions.get(targetId);
    if (!sessionId) throw errors.unsupportedApi(`target session ${targetId}`);
    return sessionId;
  }

  async function executeCdp(record, command, params, target) {
    const method = stringParam(params, 'method');
    if (!method) throw errors.invalidArgument('executeCdp requires a method.');
    const commandParams = params.commandParams ?? {};
    const sessionId = targetSessionId(record, target);
    if (method.startsWith('Input.') && !INPUT_METHODS.has(method)) throw errors.unsupportedApi(method);
    if (params.passive !== true) ctx.tabs.markActive(record);
    record.subscribers.add(command.connection);
    return await queued(record, command, async () => {
      await ensureAttached(record);
      await viewports.settled(record);
      if (method.startsWith('Input.')) await send(record, 'Emulation.setFocusEmulationEnabled', { enabled: true }, sessionId);
      if (method === 'Page.navigate' && !sessionId) return await navigate(record, commandParams.url, commandParams);
      if (method === 'Page.reload') record.navigationFailure = null;
      if (method === 'Page.close' || method === 'Target.closeTarget') {
        await ctx.tabs.close(record);
        return {};
      }
      try {
        return sessionId ? await send(record, method, commandParams, sessionId) : await sendTopLevel(record, method, commandParams);
      } catch (error) {
        if (isNodeStale(method, commandParams, errorMessage(error))) {
          throw errors.nodeStale(commandParams.backendNodeId ?? commandParams.nodeId ?? commandParams.objectId ?? method);
        }
        throw error;
      }
    });
  }

  async function attachTarget(record, command, targetId) {
    if (!targetId) throw errors.unsupportedApi('attachTarget without targetId');
    record.subscribers.add(command.connection);
    return await queued(record, command, async () => {
      let result;
      try {
        result = await send(record, 'Target.attachToTarget', { targetId, flatten: true });
      } catch {
        throw errors.unsupportedApi(`attachTarget(${targetId})`);
      }
      if (!result.sessionId) throw errors.unsupportedApi(`attachTarget(${targetId})`);
      record.targetSessions.set(targetId, result.sessionId);
      return { ok: true, sessionId: result.sessionId };
    });
  }

  async function detachTarget(record, command, targetId) {
    const sessionId = targetId ? record.targetSessions.get(targetId) : undefined;
    if (!sessionId) return { ok: true };
    return await queued(record, command, async () => {
      await send(record, 'Target.detachFromTarget', { sessionId });
      record.targetSessions.delete(targetId);
      return { ok: true };
    });
  }

  function handleEvent(source, method, params = {}) {
    const record = ctx.records.get(source.tabId);
    if (!record?.attached) return;
    if (method === 'Target.detachedFromTarget' && typeof params.targetId === 'string') {
      record.targetSessions.delete(params.targetId);
    }
    if (!source.sessionId && method === 'Page.frameNavigated' && params.frame && !params.frame.parentId) {
      record.frameUrl = params.frame.url ?? record.frameUrl;
      if (params.frame.unreachableUrl) {
        recordFailure(record, {
          errorDescription: 'Chromium error page after navigation.',
          validatedURL: params.frame.unreachableUrl,
          finalURL: record.frameUrl
        });
      }
    }
    emit(record, method, params, source.sessionId);
  }

  function handleDetach(source, reason) {
    const record = ctx.records.get(source.tabId);
    if (!record?.attached) return;
    record.attached = false;
    record.detachReason = reason;
    record.targetSessions.clear();
    record.screencast = false;
    emit(record, 'Inspector.detached', { reason });
    if (reason !== 'canceled_by_user') return;
    ctx.overlay.deactivate(record.tabId);
    for (const controller of record.inflight) controller.abort(stoppedByUser());
  }

  function tabLoaded(tabId) {
    for (const finish of [...(loadWaiters.get(tabId) ?? [])]) finish();
  }

  return {
    ensureAttached, detach, executeCdp, attachTarget, detachTarget, navigate, waitForLoad, goHistory, reload,
    handleEvent, handleDetach, tabLoaded, viewports, queued
  };
}

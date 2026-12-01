import { createBackend } from './backend.js';
import { errorMessage } from './errors.js';
import { browserFamily } from './identity.js';

const HOST_NAME = 'com.dotcraft.chromeextension';
const RECONNECT_DELAY_MS = 5000;
const RECONNECT_ALARM = 'dotcraft-native-reconnect';
const RECONNECT_ALARM_PERIOD_MINUTES = 0.5;

let nativePort = null;
let connectionState = 'disconnected';
let connectionError = null;
let reconnectTimer = null;

function postNative(message) {
  try {
    nativePort?.postMessage(message);
  } catch (error) {
    console.warn(errorMessage(error));
  }
}

const backend = createBackend({ chrome, send: postNative, userAgent: navigator.userAgent });

function clearReconnect() {
  clearTimeout(reconnectTimer);
  reconnectTimer = null;
  void chrome.alarms.clear(RECONNECT_ALARM);
}

function scheduleReconnect() {
  connectionState = 'reconnecting';
  if (reconnectTimer === null) {
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connectNative();
    }, RECONNECT_DELAY_MS);
  }
  void chrome.alarms.create(RECONNECT_ALARM, { periodInMinutes: RECONNECT_ALARM_PERIOD_MINUTES });
}

function connectNative() {
  if (nativePort) return nativePort;
  let port;
  try {
    port = chrome.runtime.connectNative(HOST_NAME);
  } catch (error) {
    connectionError = errorMessage(error);
    scheduleReconnect();
    return null;
  }
  nativePort = port;
  connectionState = 'connected';
  connectionError = null;
  clearReconnect();
  port.onMessage.addListener((message) => {
    if (nativePort !== port || backend.handleNativeMessage(message)) return;
    if (message?.type === 'hostError') connectionError = message.error || 'Native host error.';
  });
  port.onDisconnect.addListener(() => {
    if (nativePort !== port) return;
    nativePort = null;
    connectionError = chrome.runtime.lastError?.message || null;
    void backend.reset();
    scheduleReconnect();
  });
  return port;
}

function popupStatus() {
  return {
    state: connectionState,
    connected: connectionState === 'connected',
    error: connectionState === 'connected' ? null : connectionError,
    browserName: browserFamily(navigator.userAgent).name,
    version: chrome.runtime.getManifest().version
  };
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === RECONNECT_ALARM) connectNative();
});

chrome.runtime.onStartup.addListener(() => {
  connectNative();
});

chrome.runtime.onInstalled.addListener(() => {
  connectNative();
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === 'dotcraft-popup-status') {
    connectNative();
    sendResponse({ ok: true, status: popupStatus() });
    return false;
  }
  if (message?.type === 'dotcraft-popup-open-settings') {
    const port = connectNative();
    if (port) {
      port.postMessage({ type: 'openSettings' });
      sendResponse({ ok: true, status: popupStatus() });
    } else {
      sendResponse({ ok: false, error: connectionError || 'DotCraft is not connected.', status: popupStatus() });
    }
    return false;
  }
  return false;
});

connectNative();

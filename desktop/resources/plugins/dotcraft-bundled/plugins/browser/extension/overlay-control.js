const OVERLAY_SCRIPT = 'overlay.js';
const CURSOR_ARRIVAL_TIMEOUT_MS = 1500;

export function createOverlayControl(chrome) {
  const overlays = new Map();
  const suppressions = new Map();
  let nextSequence = 1;

  async function message(tabId, payload) {
    try {
      return await chrome.tabs.sendMessage(tabId, { type: 'dotcraft-overlay', ...payload }, { frameId: 0 });
    } catch {
      return null;
    }
  }

  function state(tabId) {
    const overlay = overlays.get(tabId);
    return {
      action: 'state',
      active: overlay !== undefined,
      suppressed: (suppressions.get(tabId) ?? 0) > 0,
      sessionName: overlay?.sessionName ?? ''
    };
  }

  async function apply(tabId) {
    if (!overlays.has(tabId)) return;
    try {
      await chrome.scripting.executeScript({ target: { tabId, frameIds: [0] }, files: [OVERLAY_SCRIPT] });
    } catch {
      return;
    }
    await message(tabId, state(tabId));
  }

  async function canAnimate(tabId) {
    try {
      const tab = await chrome.tabs.get(tabId);
      if (tab.active !== true) return false;
      return (await chrome.windows.get(tab.windowId)).focused === true;
    } catch {
      return false;
    }
  }

  return {
    activate(tabId, sessionName = '') {
      const current = overlays.get(tabId);
      if (current?.sessionName === sessionName) return;
      overlays.set(tabId, { sessionName });
      if (current) void message(tabId, state(tabId));
      else void apply(tabId);
    },

    deactivate(tabId) {
      suppressions.delete(tabId);
      if (overlays.delete(tabId)) void message(tabId, { action: 'state', active: false, suppressed: false });
    },

    isActive(tabId) {
      return overlays.has(tabId);
    },

    async suppress(tabId, delta) {
      const count = Math.max(0, (suppressions.get(tabId) ?? 0) + delta);
      if (count > 0) suppressions.set(tabId, count);
      else suppressions.delete(tabId);
      if (overlays.has(tabId)) await message(tabId, state(tabId));
    },

    restore(tabId) {
      void apply(tabId);
    },

    async moveCursor(tabId, x, y, waitForArrival) {
      if (!overlays.has(tabId)) return;
      const sequence = nextSequence++;
      const animate = waitForArrival && await canAnimate(tabId);
      const delivered = message(tabId, { action: 'move', x, y, sequence, animate });
      if (!animate) return;
      let timer;
      await Promise.race([delivered, new Promise((resolve) => { timer = setTimeout(resolve, CURSOR_ARRIVAL_TIMEOUT_MS); })]);
      clearTimeout(timer);
    },

    forget(tabId) {
      overlays.delete(tabId);
      suppressions.delete(tabId);
    },

    async hideAll() {
      const tabIds = [...overlays.keys()];
      overlays.clear();
      suppressions.clear();
      await Promise.all(tabIds.map((tabId) => message(tabId, { action: 'state', active: false, suppressed: false })));
    }
  };
}

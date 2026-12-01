export const DEFAULT_GROUP_TITLE = 'DotCraft';

export class Session {
  constructor(id) {
    this.id = id;
    this.name = '';
    this.isSubagent = false;
    this.tabIds = new Set();
    this.selectedTabId = null;
    this.hasActivatedTab = false;
    this.recentUserTabIds = new Set();
    this.pendingViewport = undefined;
    this.turnId = undefined;
    this.finished = false;
    this.used = false;
    this.marks = new Map();
  }

  get groupTitle() {
    return this.name || DEFAULT_GROUP_TITLE;
  }

  recordUse(turnId) {
    if (turnId !== this.turnId) {
      this.turnId = turnId;
      this.finished = false;
      this.marks.clear();
    }
    this.used = true;
  }

  takeTurnMarks(turnId) {
    if (turnId !== this.turnId || this.finished || !this.used) return null;
    this.finished = true;
    const marks = new Map(this.marks);
    this.marks.clear();
    return marks;
  }
}

export function createTabGroups(chrome) {
  const groups = new Map();
  const queues = new Map();

  function queue(key, change) {
    const next = (queues.get(key) ?? Promise.resolve()).then(change);
    queues.set(key, next.catch(() => {}));
    return next;
  }

  async function add(tab, key, title) {
    const windows = groups.get(key) ?? new Map();
    groups.set(key, windows);
    const existing = windows.get(tab.windowId);
    if (existing !== undefined) {
      try {
        await chrome.tabs.group({ groupId: existing, tabIds: [tab.id] });
        return;
      } catch {
        windows.delete(tab.windowId);
      }
    }
    const groupId = await chrome.tabs.group({ createProperties: { windowId: tab.windowId }, tabIds: [tab.id] });
    windows.set(tab.windowId, groupId);
    await chrome.tabGroups.update(groupId, { title, color: 'blue' });
  }

  async function retitle(key, title) {
    const windows = groups.get(key);
    if (!windows) return;
    for (const [windowId, groupId] of windows) {
      try {
        await chrome.tabGroups.update(groupId, { title });
      } catch {
        windows.delete(windowId);
      }
    }
  }

  return {
    add: (tab, key, title) => queue(key, () => add(tab, key, title)),
    retitle: (key, title) => queue(key, () => retitle(key, title)),
    forget: (key) => groups.delete(key),
    clear: () => groups.clear()
  };
}

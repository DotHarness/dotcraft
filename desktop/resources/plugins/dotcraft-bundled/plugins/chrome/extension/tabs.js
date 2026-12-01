import { errors } from './errors.js';
import { Session } from './sessions.js';
import { isListedUrl, navigationUrl, tabUrl } from './urls.js';
import { createViewportState, viewportSize } from './viewport.js';

function positiveInteger(value) {
  const numeric = Number(value);
  return Number.isInteger(numeric) && numeric > 0 ? numeric : null;
}

function parseKeep(value) {
  const keep = new Map();
  if (value == null) return keep;
  const shape = 'use { tabId, status: "deliverable"|"handoff" }';
  if (!Array.isArray(value)) throw errors.invalidArgument(`finalizeTabs keep must be an array, ${shape}.`);
  for (const entry of value) {
    const tabId = positiveInteger(entry?.tabId);
    if (!tabId) throw errors.invalidArgument(`finalizeTabs keep entries require a positive integer tabId, ${shape}.`);
    if (entry.status !== 'handoff' && entry.status !== 'deliverable') {
      throw errors.invalidArgument(`finalizeTabs keep entries must include status "handoff" or "deliverable", ${shape}.`);
    }
    keep.set(tabId, entry.status);
  }
  return keep;
}

function userTabSnapshot(tab) {
  return { id: tab.id, tabId: tab.id, url: tabUrl(tab), title: tab.title ?? '', loading: tab.status === 'loading', active: tab.active === true };
}

export function createTabs(ctx) {
  const { chrome, records, sessions } = ctx;

  function session(sessionId) {
    let existing = sessions.get(sessionId);
    if (!existing) {
      existing = new Session(sessionId);
      sessions.set(sessionId, existing);
    }
    return existing;
  }

  function register(owner, tabId, origin, hidden = false) {
    const record = {
      tabId, session: owner, origin, hidden,
      attached: false, attaching: null, detachReason: null, screencast: false,
      subscribers: new Set(), targetSessions: new Map(), inflight: new Set(),
      queue: Promise.resolve(), viewport: createViewportState(),
      navigationFailure: null, frameUrl: ''
    };
    records.set(tabId, record);
    owner.tabIds.add(tabId);
    return record;
  }

  function forget(record) {
    if (records.get(record.tabId) === record) records.delete(record.tabId);
    record.session.tabIds.delete(record.tabId);
    if (record.session.selectedTabId === record.tabId) record.session.selectedTabId = null;
    ctx.overlay.forget(record.tabId);
  }

  function sessionRecords(owner) {
    return [...owner.tabIds].map((tabId) => records.get(tabId)).filter(Boolean);
  }

  function requireTab(owner, value, field = 'tabId') {
    const tabId = positiveInteger(value);
    if (!tabId) throw errors.invalidArgument(`Browser backend command requires a positive integer ${field}.`);
    const record = records.get(tabId);
    if (!record || record.session !== owner) throw errors.tabStale(tabId);
    return record;
  }

  async function snapshot(record) {
    let tab;
    try {
      tab = await chrome.tabs.get(record.tabId);
    } catch {
      forget(record);
      throw errors.tabStale(record.tabId);
    }
    return { ...userTabSnapshot(tab), active: record.session.selectedTabId === record.tabId };
  }

  function markActive(record) {
    ctx.overlay.activate(record.tabId, record.session.name);
  }

  async function release(record) {
    ctx.overlay.deactivate(record.tabId);
    forget(record);
    await ctx.cdp.detach(record);
  }

  async function retain(record) {
    ctx.overlay.deactivate(record.tabId);
    await ctx.cdp.detach(record);
  }

  async function close(record) {
    forget(record);
    await ctx.cdp.detach(record, 'target_closed');
    await chrome.tabs.remove(record.tabId).catch(() => {});
  }

  async function finalizeWith(owner, keep) {
    const result = { ok: true, kept: [], closed: [], released: [] };
    owner.marks.clear();
    for (const record of sessionRecords(owner)) {
      const status = keep.get(record.tabId);
      if (status) {
        owner.marks.set(record.tabId, status);
        result.kept.push(record.tabId);
        if (status === 'deliverable' || record.origin === 'claimed') await release(record);
        else await retain(record);
      } else if (record.origin === 'claimed') {
        await release(record);
        result.released.push(record.tabId);
      } else {
        await close(record);
        result.closed.push(record.tabId);
      }
    }
    return result;
  }

  async function dispose(owner) {
    for (const record of sessionRecords(owner)) {
      if (record.origin === 'claimed') await release(record);
      else await close(record);
    }
    ctx.groups.forget(owner.id);
    sessions.delete(owner.id);
  }

  function applyPendingViewport(owner, record) {
    const size = owner.pendingViewport;
    if (!size) return;
    owner.pendingViewport = undefined;
    ctx.cdp.viewports.set(record, size).catch(() => {});
  }

  async function setViewport(owner, size) {
    const controlled = sessionRecords(owner).filter((record) => !record.hidden);
    const record = controlled.find((item) => item.tabId === owner.selectedTabId) ?? controlled[0];
    if (!record) {
      owner.pendingViewport = size;
      return {};
    }
    await (size ? ctx.cdp.viewports.set(record, size) : ctx.cdp.viewports.reset(record));
    return {};
  }

  return {
    session, requireTab, markActive, close, snapshot,

    async getTabs(owner) {
      const visible = sessionRecords(owner).filter((record) => !record.hidden);
      const tabs = await Promise.all(visible.map((record) => snapshot(record).catch(() => null)));
      return tabs.filter(Boolean);
    },

    async getUserTabs(owner) {
      const tabs = (await chrome.tabs.query({}))
        .filter((tab) => isListedUrl(tabUrl(tab)) && records.get(tab.id)?.origin !== 'created')
        .map(userTabSnapshot);
      owner.recentUserTabIds = new Set(tabs.map((tab) => tab.id));
      return tabs;
    },

    async claimUserTab(owner, params) {
      const tabId = positiveInteger(params.tabId);
      if (!tabId || !owner.recentUserTabIds.has(tabId)) {
        throw errors.invalidArgument('Cannot claim browser tab: pass a tab id from the current session latest getUserTabs result.');
      }
      const existing = records.get(tabId);
      if (existing && existing.session !== owner) {
        throw errors.invalidArgument('Browser tab is controlled by another DotCraft session.');
      }
      const record = existing ?? register(owner, tabId, 'claimed');
      owner.selectedTabId = tabId;
      try {
        const result = await snapshot(record);
        markActive(record);
        applyPendingViewport(owner, record);
        return result;
      } catch (error) {
        if (!existing) forget(record);
        throw error;
      }
    },

    async createTab(owner, params, command) {
      const url = typeof params.url === 'string' && params.url.trim() ? navigationUrl(params.url) : null;
      const hidden = params.hidden === true;
      const activate = !hidden && !owner.isSubagent && !owner.hasActivatedTab;
      const window = await chrome.windows.getLastFocused({ windowTypes: ['normal'] }).catch(() => null);
      const tab = await chrome.tabs.create({ url: 'about:blank', active: activate, ...(window ? { windowId: window.id } : {}) });
      if (activate) owner.hasActivatedTab = true;
      const record = register(owner, tab.id, 'created', hidden);
      if (!hidden) owner.selectedTabId = tab.id;
      await ctx.groups.add(tab, owner.id, owner.groupTitle).catch(() => {});
      if (!hidden) applyPendingViewport(owner, record);
      if (url && url !== 'about:blank') {
        markActive(record);
        record.subscribers.add(command.connection);
        await ctx.cdp.queued(record, command, async () => {
          const result = await ctx.cdp.navigate(record, url);
          if (result.loaderId) await ctx.cdp.waitForLoad(record, command.signal);
        });
      }
      return await snapshot(record);
    },

    finalizeTabs: (owner, params) => finalizeWith(owner, parseKeep(params.keep)),

    async nameSession(owner, params) {
      owner.name = String(params.name ?? '').trim();
      if (owner.name) await ctx.groups.retitle(owner.id, owner.name).catch(() => {});
      for (const record of sessionRecords(owner)) {
        if (ctx.overlay.isActive(record.tabId)) markActive(record);
      }
      return { ok: true, name: owner.name };
    },

    async turnEnded(sessionId, turnId, isSubagent) {
      const owner = sessions.get(sessionId);
      if (!owner) return { ok: true };
      if (isSubagent || owner.isSubagent) {
        await dispose(owner);
        return { ok: true };
      }
      owner.pendingViewport = undefined;
      const marks = owner.takeTurnMarks(turnId);
      if (marks) await finalizeWith(owner, marks);
      return { ok: true };
    },

    markTab(owner, params) {
      const record = requireTab(owner, params.tab_id, 'tab_id');
      if (params.status !== 'handoff' && params.status !== 'deliverable') {
        throw errors.invalidArgument('tab_mark requires status handoff or deliverable.');
      }
      owner.marks.set(record.tabId, params.status);
      markActive(record);
      return { ok: true };
    },

    setViewport: (owner, params) => setViewport(owner, viewportSize(params.width, params.height)),
    resetViewport: (owner) => setViewport(owner, undefined),

    tabRemoved(tabId) {
      const record = records.get(tabId);
      if (!record) return;
      forget(record);
      for (const controller of record.inflight) controller.abort(errors.tabStale(tabId));
      void ctx.cdp.detach(record, 'target_closed');
    },

    async reset() {
      const all = [...records.values()];
      records.clear();
      sessions.clear();
      ctx.groups.clear();
      await Promise.all([
        ctx.overlay.hideAll(),
        ...all.map(async (record) => {
          record.subscribers.clear();
          for (const controller of record.inflight) controller.abort(errors.commandCancelled('The browser backend disconnected.'));
          if (record.attached) await chrome.debugger.detach({ tabId: record.tabId }).catch(() => {});
          record.attached = false;
        })
      ]);
    }
  };
}

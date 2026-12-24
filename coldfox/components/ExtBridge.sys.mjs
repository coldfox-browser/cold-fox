/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Shared state between the Cold Fox window and the WebExtension glue
// (ext-coldfox*.js), which runs in the extension machinery's own global.
export const ExtBridge = {
  // Set by main.js: { window, tabs, getSelected(), newTab(), closeTab(), selectTab(), load() }
  _host: null,
  get host() {
    return this._host;
  },
  // A private window is never handed to extensions.
  set host(host) {
    if (!host?.window?.browsingContext?.usePrivateBrowsing) {
      this._host = host;
    }
  },
  // Extension id -> browserAction API instance (see ext-coldfox-action.js).
  actions: new Map(),
  // Extension id -> right-click entries of that extension (see ext-coldfox-menus.js).
  menus: new Map(),
  // Extension id -> the keyboard shortcuts it asked for (see ext-coldfox-commands.js).
  commands: new Map(),
  // Extension id -> its sidebarAction API instance (see ext-coldfox-sidebar.js).
  sidebars: new Map(),
  // Restoring a session (see main.js): tabs of the windows that are still opening.
  restoreQueue: [],
  // Cold Fox windows that a command line asked for and that have no tabs yet, "normal" and
  // "private": { window, links }. Links that arrive meanwhile wait here (see ColdFoxGlue).
  opening: {},
  // pinned.json, read once for all windows. Read here: a promise made in a window would keep
  // that window in memory after it closed.
  // null while another program holds the file. files is SafeFile.
  readPinned(files, path) {
    return files.read(path, this.checkPinned).then(found => (found.unreadable ? null : found.value || []));
  },
  // The entries of pinned.json that can be used (see SafeFile).
  checkPinned(saved, lost) {
    if (!Array.isArray(saved)) {
      throw new Error("not a list");
    }
    return saved.filter(p => typeof p?.url === "string" || (lost(), false));
  },
  // Recently closed tabs of the normal windows, oldest first, for tab search (Ctrl+Shift+A).
  // Never anything of a private window. Kept until the browser quits.
  closedTabs: [],
  _tabListeners: new Set(),
  _actionListeners: new Set(),
  _sidebarListeners: new Set(),

  get window() {
    return this.host?.window ?? null;
  },

  onTab(fn) {
    this._tabListeners.add(fn);
  },

  offTab(fn) {
    this._tabListeners.delete(fn);
  },

  _lastTabId: 0,

  // Tab ids are unique across windows: an id an extension holds never means another tab.
  newTabId() {
    return ++this._lastTabId;
  },

  // Made here, not in the window: the entry must outlive the window that closed the tab.
  keepClosed(url, title, time) {
    let closed = { url, title, time };
    this.closedTabs.push(closed);
    this.closedTabs.splice(0, Math.max(0, this.closedTabs.length - 25));
    return closed;
  },

  dropClosed(closed) {
    let i = this.closedTabs.indexOf(closed);
    if (i >= 0) {
      this.closedTabs.splice(i, 1);
    }
  },

  // History was cleared: Ctrl+Shift+T in any window must not bring them back either.
  forgetClosed() {
    for (let closed of this.closedTabs.splice(0)) {
      closed.taken = true;
    }
  },

  // Pages deleted from history: the closed tabs that showed them go too.
  forgetClosedWhere(match) {
    for (let closed of this.closedTabs.filter(match)) {
      closed.taken = true;
      this.dropClosed(closed);
    }
  },

  // type: created | removed | activated | updated
  emitTab(type, tab, info = {}) {
    // Extensions work on the host window's tabs; events of other windows' tabs mean nothing to them.
    if (tab.list !== this.host?.tabs) {
      return;
    }
    for (let fn of [...this._tabListeners]) {
      try {
        // nor do they hear about its tabs
        if (!tab.node?.ownerDocument.documentElement.hasAttribute("private")) {
          fn(type, tab, info);
        }
      } catch (e) {
        console.error(e);
      }
    }
  },

  onActions(fn) {
    this._actionListeners.add(fn);
  },

  offActions(fn) {
    this._actionListeners.delete(fn);
  },

  onSidebars(fn) {
    this._sidebarListeners.add(fn);
  },

  offSidebars(fn) {
    this._sidebarListeners.delete(fn);
  },

  // A sidebar came or went, or an extension changed its title, icon or page.
  sidebarsChanged() {
    for (let fn of [...this._sidebarListeners]) {
      try {
        fn();
      } catch (e) {
        console.error(e);
      }
    }
  },

  actionsChanged() {
    for (let fn of [...this._actionListeners]) {
      try {
        fn();
      } catch (e) {
        console.error(e);
      }
    }
  },
};

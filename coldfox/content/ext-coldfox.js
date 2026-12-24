/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

// Glue the WebExtension machinery needs from the application: our own tab and
// window trackers backed by the Cold Fox window (see main.js), the Tab/Window
// wrappers and the TabContext used by the toolbar button API.

/* globals global, TabBase, WindowBase, TabTrackerBase, WindowTrackerBase, TabManagerBase, WindowManagerBase, EventEmitter, ExtensionUtils, ExtensionCommon */

var { ExtBridge } = ChromeUtils.importESModule("resource:///modules/ExtBridge.sys.mjs");
var { ExtensionError: CFExtensionError } = ExtensionUtils;
var { defineLazyGetter: cfDefineLazyGetter } = ExtensionCommon;

const CF_WINDOW_TYPE = "coldfox:main";

function cfHost() {
  return ExtBridge.host;
}

function cfTabs() {
  return cfHost()?.tabs ?? [];
}

class CFWindowTracker extends WindowTrackerBase {
  isBrowserWindowInitialized() {
    return true;
  }

  isBrowserWindow(window) {
    return window?.document?.documentElement?.getAttribute("windowtype") === CF_WINDOW_TYPE;
  }

  *browserWindows() {
    let w = ExtBridge.window;
    if (w && !w.closed) {
      yield w;
    }
  }

  get topWindow() {
    return ExtBridge.window;
  }

  get topNonPBWindow() {
    return ExtBridge.window;
  }

  getTopNormalWindow() {
    return ExtBridge.window;
  }
}

class CFTabTracker extends TabTrackerBase {
  init() {
    if (this.initialized) {
      return;
    }
    this.initialized = true;
    ExtBridge.onTab((type, tab, info) => {
      let windowId = windowTracker.getId(ExtBridge.window);
      switch (type) {
        case "created":
          this.emit("tab-created", { nativeTab: tab, currentTabSize: null });
          break;
        case "removed":
          this.emit("tab-removed", { nativeTab: tab, tabId: tab.id, windowId, isWindowClosing: false });
          break;
        case "activated":
          this.emit("tab-activated", {
            nativeTab: tab,
            tabId: tab.id,
            windowId,
            previousTabId: info.previous?.id,
            previousTabIsPrivate: false,
          });
          break;
        case "updated":
          this.emit("tab-updated", { nativeTab: tab, changed: info });
          break;
      }
    });
  }

  getId(nativeTab) {
    return nativeTab.id;
  }

  getTab(tabId, default_ = undefined) {
    let tab = cfTabs().find(t => t.id === tabId);
    if (tab) {
      return tab;
    }
    if (default_ !== undefined) {
      return default_;
    }
    throw new CFExtensionError(`Invalid tab ID: ${tabId}`);
  }

  getTabForBrowser(browser) {
    return cfTabs().find(t => t.browser === browser) ?? null;
  }

  getBrowserData(browser) {
    let tab = browser ? this.getTabForBrowser(browser) : null;
    if (!tab) {
      return { tabId: -1, windowId: -1 };
    }
    return { tabId: tab.id, windowId: windowTracker.getId(ExtBridge.window) };
  }

  get activeTab() {
    return cfHost()?.getSelected() ?? null;
  }

  async awaitTabReady() {}

  maybeWaitForTabOpen() {
    return Promise.resolve();
  }
}

global.windowTracker = new CFWindowTracker();
global.tabTracker = new CFTabTracker();

class CFTab extends TabBase {
  get browser() {
    return this.nativeTab.browser;
  }

  get browsingContext() {
    return this.browser?.browsingContext ?? null;
  }

  get innerWindowID() {
    return this.browser?.innerWindowID ?? 0;
  }

  get _incognito() {
    return false;
  }

  get _url() {
    return this.browser?.currentURI?.spec || this.nativeTab.url || "about:blank";
  }

  get _uri() {
    try {
      return Services.io.newURI(this._url);
    } catch (e) {
      return Services.io.newURI("about:blank");
    }
  }

  get _title() {
    return this.browser?.contentTitle || this.nativeTab.title || "";
  }

  get _favIconUrl() {
    return undefined;
  }

  get lastAccessed() {
    return this.nativeTab.lastActive;
  }

  get audible() {
    return !!this.browser?.browsingContext?.mediaController?.isAudible;
  }

  get autoDiscardable() {
    return true;
  }

  get cookieStoreId() {
    return "firefox-default";
  }

  get openerTabId() {
    return undefined;
  }

  get discarded() {
    return !!(this.nativeTab.sleeping || this.nativeTab.pending);
  }

  get height() {
    return this.browser?.clientHeight ?? 0;
  }

  get width() {
    return this.browser?.clientWidth ?? 0;
  }

  get hidden() {
    return false;
  }

  get index() {
    return cfTabs().indexOf(this.nativeTab);
  }

  get mutedInfo() {
    return { muted: !!this.nativeTab.muted };
  }

  get sharingState() {
    return { camera: false, microphone: false };
  }

  get pinned() {
    return !!this.nativeTab.pinned;
  }

  get active() {
    return cfHost()?.getSelected() === this.nativeTab;
  }

  get highlighted() {
    return this.active;
  }

  get status() {
    return this.nativeTab.loading ? "loading" : "complete";
  }

  get window() {
    return ExtBridge.window;
  }

  get windowId() {
    return windowTracker.getId(ExtBridge.window);
  }

  get attention() {
    return false;
  }

  get isArticle() {
    return false;
  }

  get isInReaderMode() {
    return false;
  }

  get successorTabId() {
    return -1;
  }

  get groupId() {
    return -1;
  }

  get splitViewId() {
    return -1;
  }

  get frameLoader() {
    return this.browser?.frameLoader ?? null;
  }

  async queryContent(message, options) {
    if (!this.browser) {
      throw new CFExtensionError("Tab is not loaded");
    }
    return super.queryContent(message, options);
  }
}

class CFWindow extends WindowBase {
  get appWindow() {
    return null;
  }

  get type() {
    return "normal";
  }

  get focused() {
    return this.window.document.hasFocus();
  }

  get top() {
    return this.window.screenY;
  }

  get left() {
    return this.window.screenX;
  }

  get width() {
    return this.window.outerWidth;
  }

  get height() {
    return this.window.outerHeight;
  }

  get incognito() {
    return false;
  }

  get alwaysOnTop() {
    return false;
  }

  get isLastFocused() {
    return true;
  }

  get state() {
    return "normal";
  }

  get _title() {
    return this.window.document.title;
  }

  *getTabs() {
    let { tabManager } = this.extension;
    for (let nativeTab of cfTabs()) {
      let tab = tabManager.getWrapper(nativeTab);
      if (tab) {
        yield tab;
      }
    }
  }

  *getHighlightedTabs() {
    let tab = this.activeTab;
    if (tab) {
      yield tab;
    }
  }

  get activeTab() {
    let sel = cfHost()?.getSelected();
    return sel ? this.extension.tabManager.getWrapper(sel) : null;
  }

  getTabAtIndex(index) {
    let nativeTab = cfTabs()[index];
    return nativeTab ? this.extension.tabManager.getWrapper(nativeTab) : undefined;
  }
}

class CFTabManager extends TabManagerBase {
  get(tabId, default_ = undefined) {
    let nativeTab = tabTracker.getTab(tabId, default_);
    if (nativeTab && nativeTab !== default_) {
      return this.getWrapper(nativeTab);
    }
    return default_;
  }

  addActiveTabPermission(nativeTab = tabTracker.activeTab) {
    if (nativeTab) {
      return super.addActiveTabPermission(nativeTab);
    }
  }

  revokeActiveTabPermission(nativeTab = tabTracker.activeTab) {
    if (nativeTab) {
      return super.revokeActiveTabPermission(nativeTab);
    }
  }

  canAccessTab() {
    return true;
  }

  wrapTab(nativeTab) {
    return new CFTab(this.extension, nativeTab, nativeTab.id);
  }
}

class CFWindowManager extends WindowManagerBase {
  get(windowId, context) {
    return this.getWrapper(windowTracker.getWindow(windowId, context));
  }

  *getAll() {
    for (let window of windowTracker.browserWindows()) {
      let wrapped = this.getWrapper(window);
      if (wrapped) {
        yield wrapped;
      }
    }
  }

  wrapWindow(window) {
    return new CFWindow(this.extension, window, windowTracker.getId(window));
  }
}

Object.assign(global, { Tab: CFTab, Window: CFWindow });

// Per-tab data of the toolbar button API (title, badge, icon, popup, ...).
global.TabContext = class extends EventEmitter {
  constructor(getDefaultPrototype) {
    super();
    this.getDefaultPrototype = getDefaultPrototype;
    this.tabData = new WeakMap();
    this._listener = (type, tab, info) => {
      if (type === "activated") {
        this.emit("tab-select", tab);
        this.emit("location-change", tab, false);
      } else if (type === "updated" && "url" in info) {
        this.emit("location-change", tab, !info.sameDocument);
      }
    };
    ExtBridge.onTab(this._listener);
  }

  get(keyObject) {
    if (!this.tabData.has(keyObject)) {
      this.tabData.set(keyObject, Object.create(this.getDefaultPrototype(keyObject)));
    }
    return this.tabData.get(keyObject);
  }

  clear(keyObject) {
    this.tabData.delete(keyObject);
  }

  shutdown() {
    ExtBridge.offTab(this._listener);
  }
};

// eslint-disable-next-line mozilla/balanced-listeners
extensions.on("startup", (type, extension) => {
  cfDefineLazyGetter(extension, "tabManager", () => new CFTabManager(extension));
  cfDefineLazyGetter(extension, "windowManager", () => new CFWindowManager(extension));
});

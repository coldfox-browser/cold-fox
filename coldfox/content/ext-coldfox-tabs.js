/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

// A compact tabs API on top of the Cold Fox window (see main.js).

/* globals ExtensionAPIPersistent, EventManager, ExtensionError, tabTracker, windowTracker, ExtBridge */

var { ExtensionError } = ExtensionUtils;
var { ExtBridge } = ChromeUtils.importESModule("resource:///modules/ExtBridge.sys.mjs");

const SENSITIVE = new Set(["url", "title", "favIconUrl"]);

this.tabs = class extends ExtensionAPIPersistent {
  tabEvent(event, handler) {
    return ({ fire }) => {
      let { tabManager } = this.extension;
      let listener = (name, data) => handler(fire, data, tabManager);
      tabTracker.on(event, listener);
      return {
        unregister() {
          tabTracker.off(event, listener);
        },
        convert(_fire) {
          fire = _fire;
        },
      };
    };
  }

  PERSISTENT_EVENTS = {
    onActivated: this.tabEvent("tab-activated", (fire, e) => {
      fire.async({ tabId: e.tabId, previousTabId: e.previousTabId, windowId: e.windowId });
    }),
    onCreated: this.tabEvent("tab-created", (fire, e, tabManager) => {
      let tab = tabManager.getWrapper(e.nativeTab);
      if (tab) {
        fire.async(tab.convert());
      }
    }),
    onRemoved: this.tabEvent("tab-removed", (fire, e) => {
      fire.async(e.tabId, { windowId: e.windowId, isWindowClosing: false });
    }),
    onUpdated: this.tabEvent("tab-updated", (fire, e, tabManager) => {
      let tab = tabManager.getWrapper(e.nativeTab);
      if (!tab) {
        return;
      }
      let changed = {};
      for (let prop in e.changed) {
        if (prop === "sameDocument") {
          continue;
        }
        if (!SENSITIVE.has(prop) || tab.hasTabPermission) {
          changed[prop] = e.changed[prop];
        }
      }
      if (Object.keys(changed).length) {
        fire.async(tab.id, changed, tab.convert());
      }
    }),
  };

  getAPI(context) {
    let { extension } = context;
    let { tabManager } = extension;
    let host = () => ExtBridge.host;

    let getTabOrActive = tabId => {
      let tab = tabId == null ? tabTracker.activeTab : tabTracker.getTab(tabId);
      if (!tab) {
        throw new ExtensionError(tabId == null ? "No active tab" : `Invalid tab ID: ${tabId}`);
      }
      return tab;
    };

    let wrapped = tabId => {
      let w = tabManager.getWrapper(getTabOrActive(tabId));
      if (!w) {
        throw new ExtensionError(`Invalid tab ID: ${tabId}`);
      }
      return w;
    };

    let withBrowser = tabId => {
      let w = wrapped(tabId);
      if (!w.browser) {
        throw new ExtensionError("Tab is not loaded");
      }
      return w;
    };

    // An address handed over by an extension: resolved against the extension itself and
    // limited to what it may open, so it can never reach browser pages, local files or
    // run a javascript: address inside someone else's site.
    let extensionUrl = raw => {
      let url = context.uri.resolve(raw);
      if (!context.checkLoadURL(url, { dontReportErrors: true })) {
        throw new ExtensionError(`Illegal URL: ${url}`);
      }
      return url;
    };

    let inert = name =>
      new EventManager({ context, module: "tabs", event: name, register: () => () => {} }).api();

    let eventApi = name =>
      new EventManager({ context, module: "tabs", event: name, extensionApi: this }).api();

    return {
      tabs: {
        onActivated: eventApi("onActivated"),
        onCreated: eventApi("onCreated"),
        onRemoved: eventApi("onRemoved"),
        onUpdated: new EventManager({
          context,
          module: "tabs",
          event: "onUpdated",
          extensionApi: this,
        }).api(),
        onHighlighted: inert("onHighlighted"),
        onMoved: inert("onMoved"),
        onAttached: inert("onAttached"),
        onDetached: inert("onDetached"),
        onReplaced: inert("onReplaced"),
        onZoomChange: inert("onZoomChange"),

        async get(tabId) {
          return tabManager.get(tabId).convert();
        },

        getCurrent() {
          let data;
          if (context.tabId) {
            data = tabManager.get(context.tabId, undefined)?.convert();
          }
          return Promise.resolve(data);
        },

        async query(queryInfo) {
          return Array.from(tabManager.query(queryInfo, context), tab => tab.convert());
        },

        async create(props) {
          let url = props.url ? extensionUrl(props.url) : "about:blank";
          let tab = host().newTab(url, props.active !== false, props.url ? context.principal : undefined);
          if (!tab) {
            throw new ExtensionError("Could not create a tab");
          }
          return tabManager.getWrapper(tab).convert();
        },

        async update(tabId, props) {
          let tab = getTabOrActive(tabId);
          if (props.url) {
            host().load(tab, extensionUrl(props.url), context.principal);
          }
          if (props.active) {
            host().selectTab(tab);
          }
          return tabManager.getWrapper(tab).convert();
        },

        async remove(tabIds) {
          for (let id of [].concat(tabIds)) {
            host().closeTab(tabTracker.getTab(id));
          }
        },

        async reload(tabId, props) {
          let { browser } = withBrowser(tabId);
          let flags = props?.bypassCache
            ? Ci.nsIWebNavigation.LOAD_FLAGS_BYPASS_CACHE
            : Ci.nsIWebNavigation.LOAD_FLAGS_NONE;
          browser.reloadWithFlags(flags);
        },

        async goBack(tabId) {
          withBrowser(tabId).browser.goBack();
        },

        async goForward(tabId) {
          withBrowser(tabId).browser.goForward();
        },

        async duplicate(tabId) {
          let w = wrapped(tabId);
          let tab = host().newTab(w._url, true);
          return tabManager.getWrapper(tab).convert();
        },

        async discard() {},

        async warmup() {},

        async getZoom() {
          return 1;
        },

        async setZoom() {},

        async getZoomSettings() {
          return { mode: "automatic", scope: "per-origin", defaultZoomFactor: 1 };
        },

        async setZoomSettings() {},

        async detectLanguage(tabId) {
          let results = await withBrowser(tabId).queryContent("DetectLanguage", {});
          return results[0];
        },

        async executeScript(tabId, details) {
          return withBrowser(tabId).executeScript(context, details);
        },

        async insertCSS(tabId, details) {
          return withBrowser(tabId).insertCSS(context, details);
        },

        async removeCSS(tabId, details) {
          return withBrowser(tabId).removeCSS(context, details);
        },
      },
    };
  }
};

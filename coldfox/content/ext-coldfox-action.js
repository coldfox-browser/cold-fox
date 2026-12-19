/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

// The toolbar button (browserAction / action) of an extension. The button
// itself is drawn by the Cold Fox window (ui.js); this module keeps its state.

/* globals ExtensionAPIPersistent, EventManager, TabContext, tabTracker, windowTracker */

var { ExtBridge } = ChromeUtils.importESModule("resource:///modules/ExtBridge.sys.mjs");
var { BrowserActionBase } = ChromeUtils.importESModule("resource://gre/modules/ExtensionActions.sys.mjs");
var { ExtensionParent } = ChromeUtils.importESModule("resource://gre/modules/ExtensionParent.sys.mjs");
var { IconDetails } = ExtensionParent;

const actionMap = new WeakMap();

class CFBrowserAction extends BrowserActionBase {
  constructor(extension, delegate) {
    let tabContext = new TabContext(() => this.getContextData(null));
    super(tabContext, extension);
    this.delegate = delegate;
  }

  updateOnChange() {
    ExtBridge.actionsChanged();
  }

  getTab(tabId) {
    return tabId !== null ? tabTracker.getTab(tabId) : null;
  }

  getWindow(windowId) {
    return windowId !== null ? windowTracker.getWindow(windowId) : null;
  }

  dispatchClick(tab, clickInfo) {
    this.delegate.emit("click", tab, clickInfo);
  }

  isPanelShownBlockingOpenPopup() {
    return false;
  }
}

this.browserAction = class extends ExtensionAPIPersistent {
  static for(extension) {
    return actionMap.get(extension);
  }

  async onManifestEntry() {
    let { extension } = this;
    this.action = new CFBrowserAction(extension, this);
    await this.action.loadIconData();
    actionMap.set(extension, this);
    ExtBridge.actions.set(extension.id, this);
    ExtBridge.actionsChanged();
  }

  onShutdown() {
    actionMap.delete(this.extension);
    ExtBridge.actions.delete(this.extension.id);
    this.action?.onShutdown();
    ExtBridge.actionsChanged();
  }

  // What the toolbar needs to draw the button for a tab.
  describe(nativeTab) {
    let { action, extension } = this;
    let icon = action.getProperty(nativeTab, "icon");
    let iconUrl = "";
    if (icon) {
      try {
        iconUrl = IconDetails.getPreferredIcon(icon, extension, 32).icon;
        if (typeof iconUrl === "object") {
          iconUrl = iconUrl.light || Object.values(iconUrl)[0];
        }
      } catch (e) {
        iconUrl = "";
      }
    }
    let bg = action.getProperty(nativeTab, "badgeBackgroundColor") || [217, 0, 0, 255];
    let fg = action.getTextColor(action.getContextData(nativeTab));
    return {
      id: extension.id,
      name: extension.name,
      title: action.getProperty(nativeTab, "title") || extension.name,
      iconUrl,
      badge: action.getProperty(nativeTab, "badgeText") || "",
      badgeBg: `rgba(${bg[0]}, ${bg[1]}, ${bg[2]}, ${(bg[3] ?? 255) / 255})`,
      badgeFg: `rgb(${fg[0]}, ${fg[1]}, ${fg[2]})`,
      enabled: !!action.isShownForTab(nativeTab),
    };
  }

  // Called by the toolbar. Returns the popup address, or null when the
  // extension only wanted a click event (already delivered).
  click(nativeTab, clickInfo) {
    return this.action.triggerClickOrPopup(nativeTab, clickInfo);
  }

  PERSISTENT_EVENTS = {
    onClicked({ context, fire }) {
      let { tabManager } = this.extension;
      let listener = async (_event, tab, clickInfo) => {
        if (fire.wakeup) {
          await fire.wakeup();
        }
        fire.sync(tabManager.convert(tab), clickInfo);
      };
      this.on("click", listener);
      return {
        unregister: () => {
          this.off("click", listener);
        },
        convert(newFire) {
          fire = newFire;
        },
      };
    },
    onUserSettingsChanged() {
      return { unregister() {}, convert() {} };
    },
  };

  getAPI(context) {
    let { extension } = context;
    let { action } = this;
    let namespace = extension.manifestVersion < 3 ? "browserAction" : "action";
    return {
      [namespace]: {
        ...action.api(context),
        onClicked: new EventManager({
          context,
          module: "browserAction",
          event: "onClicked",
          inputHandling: true,
          extensionApi: this,
        }).api(),
        onUserSettingsChanged: new EventManager({
          context,
          module: "browserAction",
          event: "onUserSettingsChanged",
          extensionApi: this,
        }).api(),
        getUserSettings: () => ({ isOnToolbar: true }),
        async openPopup() {
          let host = ExtBridge.host;
          host?.openActionPopup?.(extension.id);
        },
      },
    };
  }
};

global.browserActionFor = this.browserAction.for;

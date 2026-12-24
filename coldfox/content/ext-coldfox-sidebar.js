/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

// The sidebarAction API (sidebar_action in the manifest). The panel itself is drawn
// by the Cold Fox window (extsidebar.js); this module keeps what each extension set.
// Extensions work on the window used last (ExtBridge.host), never on a private one.

/* globals ExtensionAPI, ExtensionUtils, TabContext, tabTracker, windowTracker */

var { ExtBridge } = ChromeUtils.importESModule("resource:///modules/ExtBridge.sys.mjs");
var { ExtensionParent } = ChromeUtils.importESModule("resource://gre/modules/ExtensionParent.sys.mjs");

this.sidebarAction = class extends ExtensionAPI {
  async onManifestEntry() {
    let { extension } = this;
    let options = extension.manifest.sidebar_action;
    let path = options.default_icon || extension.manifest.icons;
    this.icon = path ? ExtensionParent.IconDetails.normalize({ path }, extension) : {};
    this.globals = Object.create({
      title: options.default_title || extension.name,
      icon: this.icon,
      panel: options.default_panel || "",
    });
    // what a tab sets counts before what its window sets, then what holds everywhere
    this.tabContext = new TabContext(target =>
      target.node ? this.tabContext.get(target.node.ownerDocument.defaultView) : this.globals);
    ExtBridge.sidebars.set(extension.id, this);
    ExtBridge.sidebarsChanged();
    if (extension.startupReason === "ADDON_INSTALL" && options.open_at_install) {
      extension.once("ready", () => ExtBridge.host?.extSidebar?.show(extension.id));
    }
  }

  onShutdown(isAppShutdown) {
    if (!this.tabContext) {
      return;
    }
    this.tabContext.shutdown();
    ExtBridge.sidebars.delete(this.extension.id);
    if (!isAppShutdown) {
      ExtBridge.sidebarsChanged();
    }
  }

  data(target) {
    return target ? this.tabContext.get(target) : this.globals;
  }

  // What the window needs to draw the sidebar while a tab is shown. Addresses that are
  // not the extension's own are dropped: the window never loads an icon or page from the web.
  describe(nativeTab) {
    let { extension } = this;
    let data = this.data(nativeTab);
    let own = url => typeof url === "string" && url.startsWith(extension.baseURI.spec);
    let pick = icons => {
      try {
        if (Object.keys(icons).length) {
          let icon = ExtensionParent.IconDetails.getPreferredIcon(icons, extension, 32).icon;
          icon = typeof icon === "object" ? icon.light || Object.values(icon)[0] : icon;
          return own(icon) || /^data:image\//.test(icon) ? icon : "";
        }
      } catch (e) {
        console.error(e);
      }
      return "";
    };
    return {
      id: extension.id,
      name: extension.name,
      title: data.title || extension.name,
      icon: pick(data.icon) || pick(this.icon), // one from the web falls back to the manifest's
      panel: own(data.panel) ? data.panel : "",
    };
  }

  // The tab or window that details speak of, null for all of them.
  target({ tabId, windowId }, context) {
    if (tabId != null && windowId != null) {
      throw new ExtensionUtils.ExtensionError("Only one of tabId and windowId can be specified.");
    }
    if (tabId != null) {
      return tabTracker.getTab(tabId);
    }
    return windowId != null ? windowTracker.getWindow(windowId, context) : null;
  }

  set(details, context, name, value) {
    let data = this.data(this.target(details, context));
    if (value === null) {
      delete data[name];
    } else {
      data[name] = value;
    }
    ExtBridge.sidebarsChanged();
  }

  getAPI(context) {
    let { extension } = context;
    let get = (details, name) => this.data(this.target(details, context))[name];
    let panel = () => ExtBridge.host?.extSidebar;
    return {
      sidebarAction: {
        setTitle: async details => this.set(details, context, "title", details.title),
        getTitle: details => get(details, "title"),
        setIcon: async details => {
          let icon = ExtensionParent.IconDetails.normalize(details, extension, context);
          this.set(details, context, "icon", Object.keys(icon).length ? icon : null);
        },
        setPanel: async details => {
          let url = details.panel ? context.uri.resolve(details.panel) : null;
          if (url && !url.startsWith(extension.baseURI.spec)) {
            throw new ExtensionUtils.ExtensionError("Access denied for URL " + url);
          }
          this.set(details, context, "panel", url);
        },
        getPanel: details => get(details, "panel"),
        open: async () => panel()?.show(extension.id),
        close: async () => {
          if (panel()?.isOpen(extension.id)) {
            panel().hide();
          }
        },
        toggle: async () => panel()?.toggle(extension.id),
        isOpen: async details => {
          if (details.windowId != null) {
            windowTracker.getWindow(details.windowId, context); // throws for an unknown one
          }
          return !!panel()?.isOpen(extension.id);
        },
      },
    };
  }
};

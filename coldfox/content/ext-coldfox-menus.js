/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

// The menus / contextMenus API. Entries are kept here (and on disk for event pages);
// the Cold Fox window draws them in its own menu (see extmenus.js). This is the part
// of Firefox's ext-menus.js that is not tied to its XUL menus.

/* globals ExtensionAPIPersistent, EventManager, ExtensionUtils, tabTracker */

var { ExtBridge } = ChromeUtils.importESModule("resource:///modules/ExtBridge.sys.mjs");
var { MenuSet, menuContexts, iconUrl, cleanText } = ChromeUtils.importESModule("resource:///modules/ExtMenus.sys.mjs");
var { ExtensionMenus } = ChromeUtils.importESModule("resource://gre/modules/ExtensionMenus.sys.mjs");
var { ExtensionError: CFMenuError, parseMatchPatterns: cfParsePatterns } = ExtensionUtils;

// What an extension learns about a click. The addresses and the selected text are given
// only when `full`: after the user chose its entry, or when it may see that page anyway.
function cfMenuInfo(info, ctx, full) {
  info.viewType = ctx.viewType;
  if (ctx.onVideo) {
    info.mediaType = "video";
  } else if (ctx.onAudio) {
    info.mediaType = "audio";
  } else if (ctx.onImage) {
    info.mediaType = "image";
  }
  if (ctx.frameId !== undefined) {
    info.frameId = ctx.frameId;
  }
  info.editable = !!ctx.onEditable;
  if (!full) {
    return info;
  }
  if (ctx.onLink) {
    info.linkText = ctx.linkText;
    info.linkUrl = ctx.linkUrl;
  }
  if (ctx.onImage || ctx.onAudio || ctx.onVideo) {
    info.srcUrl = ctx.srcUrl;
  }
  info.pageUrl = ctx.pageUrl;
  if (ctx.inFrame) {
    info.frameUrl = ctx.frameUrl;
  }
  if (ctx.isTextSelected) {
    info.selectionText = ctx.selectionText;
  }
  return info;
}

this.menusInternal = class extends ExtensionAPIPersistent {
  constructor(extension) {
    super(extension);
    this.ready = null;
    this.onShownListeners = 0;
    this.set = new MenuSet((patterns, forTargets) => {
      let set = cfParsePatterns(patterns, { restrictSchemes: forTargets ? false : extension.restrictSchemes });
      return { matches: url => set.matches(Services.io.newURI(url)) };
    });
  }

  // What the window needs to draw this extension's entries and to report a click.
  provider() {
    let { extension, set } = this;
    let base = extension.baseURI.spec;
    return {
      id: extension.id,
      name: cleanText(extension.name, 40) || "Extension",
      icon: iconUrl(extension.manifest.icons, base),
      view: ctx => set.view(ctx, base),
      shown: (ctx, ids) => {
        if (this.onShownListeners) {
          extension.emit("webext-menu-shown", ids, ctx);
        }
      },
      hidden: () => extension.emit("webext-menu-hidden"),
      // Returns "action" when the entry stands for the extension's toolbar button.
      click: (id, ctx, modifiers) => {
        if (!set.items.has(id)) {
          return ""; // removed while the menu was open
        }
        let { item, wasChecked } = set.click(id);
        if (item.command === (extension.manifestVersion < 3 ? "_execute_browser_action" : "_execute_action")) {
          return "action";
        }
        if (ctx.tab) {
          extension.tabManager.addActiveTabPermission(ctx.tab);
        }
        let info = { menuItemId: id };
        if (item.parentId !== undefined) {
          info.parentMenuItemId = item.parentId;
        }
        cfMenuInfo(info, ctx, true);
        if (item.type === "checkbox" || item.type === "radio") {
          info.checked = item.checked;
          info.wasChecked = wasChecked;
        }
        info.modifiers = modifiers;
        info.button = 0;
        extension.emit("webext-menu-menuitem-click", info, ctx.tab);
        return "";
      },
    };
  }

  async initExtensionMenus() {
    let { extension } = this;
    await ExtensionMenus.asyncInitForExtension(extension);
    if (extension.hasShutdown || !ExtensionMenus.shouldPersistMenus(extension)) {
      return;
    }
    // Parents come before their children in the stored map.
    let failed = [];
    for (let props of ExtensionMenus.getMenus(extension).values()) {
      try {
        this.set.create(props);
      } catch (e) {
        Cu.reportError(e);
        failed.push(props.id);
      }
    }
    if (failed.length) {
      ExtensionMenus.deleteMenus(extension, failed);
    }
  }

  onStartup() {
    ExtBridge.menus.set(this.extension.id, this.provider());
    this.ready = this.initExtensionMenus();
  }

  onShutdown() {
    ExtBridge.menus.delete(this.extension.id);
  }

  PERSISTENT_EVENTS = {
    onShown({ fire }) {
      let { extension } = this;
      let listener = (event, menuIds, ctx) => {
        let url = ctx.inFrame ? ctx.frameUrl : ctx.pageUrl;
        let full = false;
        try {
          full = !!(ctx.tab && extension.tabManager.hasActiveTabPermission(ctx.tab)) ||
            !!(url && extension.allowedOrigins.matches(Services.io.newURI(url)));
        } catch (e) {
          // an address no permission can name
        }
        let info = cfMenuInfo({ menuIds, contexts: [...menuContexts(ctx)] }, ctx, full);
        fire.sync(info, ctx.tab && extension.tabManager.convert(ctx.tab));
      };
      this.onShownListeners++;
      extension.on("webext-menu-shown", listener);
      return {
        unregister: () => {
          this.onShownListeners--;
          extension.off("webext-menu-shown", listener);
        },
        convert(_fire) {
          fire = _fire;
        },
      };
    },
    onHidden({ fire }) {
      let { extension } = this;
      let listener = () => fire.sync();
      extension.on("webext-menu-hidden", listener);
      return {
        unregister: () => extension.off("webext-menu-hidden", listener),
        convert(_fire) {
          fire = _fire;
        },
      };
    },
    onClicked({ context, fire }) {
      let { extension } = this;
      let listener = async (event, info, nativeTab) => {
        let tab = nativeTab && extension.tabManager.convert(nativeTab);
        if (fire.wakeup) {
          await fire.wakeup();
        }
        let browser = (nativeTab || tabTracker.activeTab)?.browser;
        if (browser && context) {
          context.withPendingBrowser(browser, () => fire.sync(info, tab));
        } else {
          fire.sync(info, tab);
        }
      };
      extension.on("webext-menu-menuitem-click", listener);
      return {
        unregister: () => extension.off("webext-menu-menuitem-click", listener),
        convert(_fire, _context) {
          fire = _fire;
          context = _context;
        },
      };
    },
  };

  getAPI(context) {
    let { extension } = context;
    let api = this;
    let ready = async () => {
      await api.ready;
      return !extension.hasShutdown;
    };
    // The set's plain errors, as errors the extension gets to read.
    let attempt = fn => {
      try {
        return fn();
      } catch (e) {
        throw e instanceof CFMenuError ? e : new CFMenuError(e.message);
      }
    };
    let menus = {
      refresh() {
        ExtBridge.host?.refreshMenu?.();
      },
      onShown: new EventManager({ context, module: "menusInternal", event: "onShown", name: "menus.onShown", extensionApi: this }).api(),
      onHidden: new EventManager({ context, module: "menusInternal", event: "onHidden", name: "menus.onHidden", extensionApi: this }).api(),
    };
    return {
      contextMenus: menus,
      menus,
      menusInternal: {
        async create(props) {
          if (!(await ready())) {
            return;
          }
          let persist = ExtensionMenus.shouldPersistMenus(extension);
          if (persist && !props.id) {
            throw new CFMenuError("menus.create requires an id for non-persistent background scripts.");
          }
          attempt(() => api.set.create(props));
          ExtensionMenus.addMenu(extension, props);
        },
        async update(id, props) {
          if (await ready()) {
            attempt(() => api.set.update(id, props));
            ExtensionMenus.updateMenu(extension, id, props);
          }
        },
        async remove(id) {
          if (await ready()) {
            let ids = attempt(() => api.set.remove(id));
            ExtensionMenus.deleteMenus(extension, ids);
          }
        },
        async removeAll() {
          if (await ready()) {
            api.set.clear();
            ExtensionMenus.deleteAllMenus(extension);
          }
        },
        onClicked: new EventManager({ context, module: "menusInternal", event: "onClicked", name: "menus.onClicked", extensionApi: this }).api(),
      },
    };
  }
};

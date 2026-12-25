/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

// The panel on the right that shows an extension's sidebar page. The header is Cold
// Fox's own and always says whose page it is; the title and icon come from the
// extension, so they only ever go in as text and as an image of its own.
// Private windows have no extensions and so no sidebar.

// widths in pixels
const ExtSidebarWidth = { MIN: 240, MAX: 640, STEP: 20 };
const clampExtSidebar = w => Math.max(ExtSidebarWidth.MIN, Math.min(ExtSidebarWidth.MAX, Math.round(w)));

// an extension's title or name, fit to show: one short line (see ExtMenus.sys.mjs)
const extLabel = text => ColdFoxExt.lib.cleanText(text, 80);

var ColdFoxExtSidebar = {
  wanted: "", // the extension whose sidebar this window has open, running or not
  shown: null, // { id, url, browser } of the page in the panel
  painted: "",

  init() {
    if (PRIVATE) {
      return;
    }
    this.wanted = getSetting("extSidebar");
    const redraw = () => this.render();
    // ExtBridge outlives this window: a listener left there would keep the closed window in memory.
    ExtBridge.onSidebars(redraw);
    window.addEventListener("unload", () => ExtBridge.offSidebars(redraw), { once: true });
    $("extsb-btn").addEventListener("click", e => {
      e.stopPropagation(); // or the click would close the menu it opens
      this.press();
    });
    $("extsb-close").addEventListener("click", () => this.hide());
    $("extsb-switch").addEventListener("click", e => {
      e.stopPropagation();
      this.menu($("extsb-switch"));
    });
    this.initResize();
    this.render();
  },

  isOpen(id) {
    return this.wanted === id && ExtBridge.sidebars.has(id);
  },

  show(id) {
    if (PRIVATE || !ExtBridge.sidebars.has(id)) {
      return;
    }
    this.wanted = id;
    setSetting("extSidebar", id); // the next start and the next window open it too
    setSetting("extSidebarLast", id);
    this.render();
  },

  hide() {
    globalThis.ColdFoxA11y?.closing($("extsb"));
    this.wanted = "";
    setSetting("extSidebar", "");
    this.render();
  },

  toggle(id) {
    if (this.isOpen(id)) {
      this.hide();
    } else {
      this.show(id);
    }
  },

  // The toolbar button: closes the sidebar, or opens the one used last or the only one.
  press() {
    leaveFullScreen();
    let ids = [...ExtBridge.sidebars.keys()];
    let last = getSetting("extSidebarLast");
    if (ExtBridge.sidebars.has(this.wanted)) {
      this.hide();
    } else if (ExtBridge.sidebars.has(last) || ids.length === 1) {
      this.byHand(ExtBridge.sidebars.has(last) ? last : ids[0]);
    } else {
      this.menu($("extsb-btn"));
    }
  },

  // Opened by the person: the toolbar's extensions are this window's from now on, and
  // the keyboard goes into the panel if that is what was used.
  byHand(id) {
    window.coldfoxTakeOver?.();
    this.show(id);
    if (this.shown?.browser) {
      globalThis.ColdFoxA11y?.opened($("extsb"), this.shown.browser);
    }
  },

  menu(anchor) {
    let items = [];
    for (let api of ExtBridge.sidebars.values()) {
      let d = api.describe(selected);
      let name = extLabel(d.name) || "Extension";
      items.push({
        label: extLabel(d.title) || name,
        raw: true,
        title: name,
        ...(d.icon ? { icon: d.icon } : { letter: name[0].toUpperCase() }),
        role: "menuitemradio",
        checked: d.id === this.wanted,
        action: () => this.byHand(d.id),
      });
    }
    let r = anchor.getBoundingClientRect();
    showMenu(items, r.right - 220, r.bottom + 6);
  },

  // Called whenever something may have changed, once a second too: cheap when nothing did.
  render() {
    let button = document.getElementById("extsb-btn");
    if (!button || PRIVATE) {
      return;
    }
    let count = ExtBridge.sidebars.size;
    button.hidden = !count;
    let api = ExtBridge.sidebars.get(this.wanted);
    let d = null;
    try {
      d = api?.describe(selected) || null;
    } catch (e) {
      console.error(e);
    }
    button.setAttribute("aria-pressed", String(!!d));
    let panel = $("extsb");
    panel.hidden = !d;
    document.documentElement.toggleAttribute("data-extsb", !!d);
    if (!d) {
      this.drop();
      return;
    }
    if (!document.documentElement.hasAttribute("data-resizing")) {
      this.paintWidth(getSetting("extSidebarWidth")); // not over a drag under way
    }
    $("extsb-switch").hidden = count < 2;
    let sig = JSON.stringify(d);
    if (sig !== this.painted) {
      this.painted = sig;
      let name = extLabel(d.name) || tr("Extension");
      let title = extLabel(d.title) || name;
      $("extsb-title").textContent = title;
      $("extsb-from").textContent = title === name ? tr("Extension") : tr("Extension: {name}", { name });
      $("extsb-head").title = title + " (" + name + ")";
      $("extsb-icon").replaceChildren(d.icon ? el("img", { src: d.icon, alt: "" }) : el("span", { text: name[0].toUpperCase() }));
      $("extsb-empty").hidden = !!d.panel;
    }
    this.load(d);
  },

  drop() {
    this.painted = "";
    this.shown?.browser?.remove();
    this.shown = null;
  },

  load(d) {
    if (this.shown?.id === d.id && this.shown.url === d.panel) {
      return;
    }
    this.shown?.browser?.remove();
    let state = (this.shown = { id: d.id, url: d.panel, browser: null });
    let extension = d.panel && WebExtensionPolicy.getByID(d.id)?.extension;
    if (!extension) {
      return;
    }
    let browser = (state.browser = document.createXULElement("browser"));
    browser.setAttribute("type", "content");
    browser.setAttribute("disableglobalhistory", "true");
    browser.setAttribute("messagemanagergroup", "webext-browsers");
    browser.setAttribute("webextension-view-type", "sidebar");
    browser.setAttribute("initialBrowsingContextGroupId", extension.policy.browsingContextGroupId);
    if (extension.remote) {
      browser.setAttribute("remote", "true");
      browser.setAttribute("remoteType", extension.remoteType);
      browser.setAttribute("maychangeremoteness", "true");
    }
    keepLoadEvents(browser);
    // window.close() in the page closes the sidebar, not anything of the window's
    browser.addEventListener("DOMWindowClose", e => {
      e.preventDefault();
      e.stopPropagation();
      this.hide();
    });
    // listened for before the browser goes in: a process of its own can be there at once
    let created = extension.remote && new Promise(res => browser.addEventListener("XULFrameLoaderCreated", res, { once: true }));
    $("extsb-body").append(browser);
    this.start(state, extension, created).catch(e => console.error("sidebar failed", e));
  },

  async start(state, extension, created) {
    let { browser } = state;
    if (created) {
      await created;
    } else {
      browser.contentWindow;
      for (let i = 0; i < 20 && !browser.messageManager; i++) {
        await new Promise(res => setTimeout(res, 50));
      }
    }
    const connect = () => {
      ExtensionParent.apiManager.emit("extension-browser-inserted", browser);
      browser.messageManager.loadFrameScript("chrome://extensions/content/ext-browser-content.js", false, true);
      browser.messageManager.sendAsyncMessage("Extension:InitBrowser", {});
    };
    if (this.shown !== state || !browser.messageManager) {
      return; // closed or changed meanwhile
    }
    connect();
    browser.addEventListener("DidChangeBrowserRemoteness", connect);
    applyScheme(browser);
    browser.fixupAndLoadURIString(state.url, { triggeringPrincipal: extension.principal });
  },

  paintWidth(width) {
    width = clampExtSidebar(width);
    document.documentElement.style.setProperty("--extsb-w", width + "px");
    let edge = $("extsb-resize");
    edge.setAttribute("aria-valuemin", String(ExtSidebarWidth.MIN));
    edge.setAttribute("aria-valuemax", String(ExtSidebarWidth.MAX));
    edge.setAttribute("aria-valuenow", String(width));
    edge.setAttribute("aria-valuetext", tr("{n} pixels", { n: width }));
  },

  setWidth(width) {
    setSetting("extSidebarWidth", clampExtSidebar(width));
    this.paintWidth(width);
  },

  // The left edge: drag it, or use the arrows. Double click gives the usual width.
  initResize() {
    let edge = $("extsb-resize");
    let drag = null;
    const stop = () => {
      if (!drag) {
        return;
      }
      let { width } = drag;
      drag = null;
      document.documentElement.removeAttribute("data-resizing");
      this.setWidth(width);
    };
    edge.addEventListener("mousedown", e => {
      if (e.button !== 0) {
        return;
      }
      e.preventDefault();
      // how wide it is on screen: CSS keeps it narrower in a small window
      let from = $("extsb").getBoundingClientRect().width || getSetting("extSidebarWidth");
      drag = { x: e.clientX, from, width: getSetting("extSidebarWidth") };
      document.documentElement.setAttribute("data-resizing", "");
    });
    window.addEventListener("mousemove", e => {
      if (!drag) {
        return;
      }
      if (!(e.buttons & 1)) {
        stop();
        return;
      }
      if (e.clientX !== drag.x || drag.moved) {
        drag.moved = true;
        drag.width = clampExtSidebar(drag.from - (e.clientX - drag.x));
        this.paintWidth(drag.width);
      }
    });
    window.addEventListener("mouseup", stop);
    window.addEventListener("blur", stop);
    edge.addEventListener("dblclick", () => this.setWidth(SettingsPrefs.extSidebarWidth[1]));
    edge.addEventListener("keydown", e => {
      if (e.ctrlKey || e.altKey || e.metaKey) {
        return;
      }
      let width = getSetting("extSidebarWidth");
      let next = { ArrowLeft: width + ExtSidebarWidth.STEP, ArrowRight: width - ExtSidebarWidth.STEP, Home: ExtSidebarWidth.MIN, End: ExtSidebarWidth.MAX }[e.key];
      if (next !== undefined) {
        e.preventDefault();
        this.setWidth(next);
      }
    });
  },
};

// once: documents loading inside the window send this event up too
window.addEventListener("DOMContentLoaded", () => ColdFoxExtSidebar.init(), { once: true });

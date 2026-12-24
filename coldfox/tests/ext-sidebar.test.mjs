/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Extensions' sidebars: the sidebarAction API and the panel that shows it.
// Run with: node --test "coldfox/tests/*.test.mjs"

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { App, plain } from "./lib/browser.mjs";
import * as menus from "../components/ExtMenus.sys.mjs";

const read = path => fs.readFileSync(new URL("../" + path, import.meta.url), "utf8");
const BASE = "moz-extension://1234/";

// ---------- the API ----------
function api({ manifest = {}, startupReason = "APP_STARTUP" } = {}) {
  let shown = [];
  let bridge = {
    sidebars: new Map(),
    changes: 0,
    sidebarsChanged() {
      this.changes++;
    },
    host: { extSidebar: { show: id => shown.push(id), isOpen: () => false, hide() {}, toggle() {} } },
  };
  let win = {};
  let tab = { id: 7, node: { ownerDocument: { defaultView: win } } };
  class TabContext {
    data = new WeakMap();
    constructor(proto) {
      this.proto = proto;
    }
    get(key) {
      if (!this.data.has(key)) {
        this.data.set(key, Object.create(this.proto(key)));
      }
      return this.data.get(key);
    }
    shutdown() {}
  }
  let IconDetails = {
    normalize: ({ path }) => (path ? { 32: /^\w+:/.test(path) ? path : BASE + path } : {}),
    getPreferredIcon: icons => ({ icon: icons[32] }),
  };
  let context = vm.createContext({
    TabContext,
    ExtensionAPI: class {
      constructor(extension) {
        this.extension = extension;
      }
    },
    ExtensionUtils: { ExtensionError: Error },
    ChromeUtils: { importESModule: url => (url.includes("ExtBridge") ? { ExtBridge: bridge } : { ExtensionParent: { IconDetails } }) },
    tabTracker: { getTab: () => tab },
    windowTracker: { getWindow: () => win },
    console,
  });
  vm.runInContext(read("content/ext-coldfox-sidebar.js"), context);
  let ready = [];
  let extension = {
    id: "side@test",
    name: "Side",
    startupReason,
    baseURI: { spec: BASE },
    manifest: { sidebar_action: { default_panel: BASE + "side.html", open_at_install: true, ...manifest } },
    once: (name, fn) => ready.push(fn),
  };
  let instance = new context.sidebarAction(extension);
  let calls = () => instance.getAPI({ extension, uri: { resolve: p => new URL(p, BASE).href } }).sidebarAction;
  return { instance, bridge, tab, shown, ready, calls };
}

test("an extension with a sidebar is registered, and removed with it", async () => {
  let { instance, bridge } = api();
  await instance.onManifestEntry();
  assert.equal(bridge.sidebars.get("side@test"), instance);
  assert.deepEqual(plain(instance.describe(null)), { id: "side@test", name: "Side", title: "Side", icon: "", panel: BASE + "side.html" });
  instance.onShutdown(false);
  assert.equal(bridge.sidebars.size, 0);
});

test("it opens by itself only when just installed, and only if it asks", async () => {
  for (let [startupReason, open_at_install, expected] of [["ADDON_INSTALL", true, 1], ["ADDON_INSTALL", false, 0], ["APP_STARTUP", true, 0]]) {
    let x = api({ startupReason, manifest: { open_at_install } });
    await x.instance.onManifestEntry();
    x.ready.forEach(fn => fn());
    assert.equal(x.shown.length, expected, startupReason + " " + open_at_install);
  }
});

test("what a tab sets counts before what holds everywhere", async () => {
  let { instance, calls, tab } = api();
  await instance.onManifestEntry();
  await calls().setTitle({ title: "All" });
  await calls().setTitle({ tabId: 7, title: "This tab" });
  await calls().setPanel({ tabId: 7, panel: "tab.html" });
  assert.equal(instance.describe(tab).title, "This tab");
  assert.equal(instance.describe(tab).panel, BASE + "tab.html");
  assert.equal(instance.describe(null).title, "All");
  await calls().setTitle({ tabId: 7, title: null });
  assert.equal(instance.describe(tab).title, "All");
});

test("the panel and the icon can only be the extension's own", async () => {
  let { instance, calls } = api({ manifest: { default_icon: "a.png" } });
  await instance.onManifestEntry();
  for (let bad of ["https://evil.example/", "chrome://coldfox/content/main.xhtml", "file:///C:/x.html", "moz-extension://other/x.html"]) {
    await assert.rejects(calls().setPanel({ panel: bad }), /Access denied/, bad);
  }
  assert.equal(instance.describe(null).panel, BASE + "side.html");
  await calls().setIcon({ path: "http://tracker.example/x.png" });
  assert.equal(instance.describe(null).icon, BASE + "a.png");
});

// ---------- the panel ----------
async function browser({ prefs = {}, private: isPrivate = false, sidebars = [] } = {}) {
  let app = new App({ prefs });
  let win = await app.open({ urls: ["https://a.example/"], private: isPrivate });
  win.context.ColdFoxExt = { lib: menus };
  win.context.WebExtensionPolicy = { getByID: () => ({ extension: { remote: false, principal: {}, policy: { browsingContextGroupId: 1 } } }) };
  // the bridge is one for all windows: nothing of an earlier test may stay in it
  win.run("ExtBridge.sidebars.clear()");
  sidebars.forEach(s => add(win, s));
  win.run(read("content/extsidebar.js") + "\nColdFoxExtSidebar.init();");
  return { app, win, side: win.context.ColdFoxExtSidebar };
}

function add(win, id, over = {}) {
  win.context.ExtBridge_add = { id, describe: () => ({ id, name: id, title: id, icon: "", panel: BASE + id + ".html", ...over }) };
  win.run("ExtBridge.sidebars.set(ExtBridge_add.id, ExtBridge_add); ExtBridge.sidebarsChanged()");
}

const panels = win => win.$("extsb-body").querySelectorAll("browser");

test("without a sidebar extension there is no button and no panel", async () => {
  let { win, side } = await browser();
  assert.equal(win.$("extsb-btn").hidden, true);
  assert.equal(win.$("extsb").hidden, true);
  side.show("nobody");
  assert.equal(win.$("extsb").hidden, true);
  assert.equal(panels(win).length, 0);
});

test("opening shows the page and says whose it is; closing lets the page go", async () => {
  let { app, win, side } = await browser();
  add(win, "a", { name: "Real\u202Ename", title: "Line\none " + "x".repeat(200) });
  assert.equal(win.$("extsb-btn").hidden, false);
  side.show("a");
  assert.equal(win.$("extsb").hidden, false);
  assert.ok(win.$("extsb-title").textContent.startsWith("Line one x"));
  assert.equal([...win.$("extsb-title").textContent].length, 80);
  assert.equal(win.$("extsb-from").textContent, "Extension: Realname");
  assert.equal(app.prefs.get("coldfox.extsidebar.open"), "a");
  assert.equal(panels(win)[0].getAttribute("webextension-view-type"), "sidebar");
  let stopped = false;
  panels(win)[0].emit("DOMContentLoaded", { stopPropagation: () => (stopped = true) });
  assert.ok(stopped, "its load events would set the window up again");
  side.hide();
  assert.equal(win.$("extsb").hidden, true);
  assert.equal(panels(win).length, 0);
  assert.equal(app.prefs.get("coldfox.extsidebar.open"), "");
});

test("the sidebar left open comes back when its extension does", async () => {
  let { win } = await browser({ prefs: { "coldfox.extsidebar.open": "a" } });
  assert.equal(win.$("extsb").hidden, true);
  add(win, "a");
  assert.equal(win.$("extsb").hidden, false);
  win.run("ExtBridge.sidebars.clear(); ExtBridge.sidebarsChanged()"); // switched off
  assert.equal(win.$("extsb").hidden, true);
  assert.equal(panels(win).length, 0);
  add(win, "a");
  assert.equal(win.$("extsb").hidden, false);
});

test("the toolbar button opens the only one, the one used last, or asks", async () => {
  let { win, side } = await browser({ sidebars: ["a"] });
  win.$("extsb-btn").emit("click");
  assert.equal(side.wanted, "a");
  win.$("extsb-btn").emit("click");
  assert.equal(side.wanted, "");
  add(win, "b");
  win.$("extsb-btn").emit("click");
  assert.equal(side.wanted, "a");
  side.hide();
  win.run('setSetting("extSidebarLast", ""); var asked = null; showMenu = items => (asked = items.map(i => i.label))');
  win.$("extsb-btn").emit("click");
  assert.deepEqual(plain(win.run("asked")), ["a", "b"]);
  assert.equal(side.wanted, "");
});

test("the width is kept within bounds", async () => {
  let { app, win } = await browser({ sidebars: ["a"], prefs: { "coldfox.extsidebar.open": "a" } });
  let key = name => win.$("extsb-resize").emit("keydown", { key: name });
  key("ArrowLeft");
  assert.equal(app.prefs.get("coldfox.extsidebar.width"), 360);
  key("End");
  assert.equal(app.prefs.get("coldfox.extsidebar.width"), 640);
  key("Home");
  key("ArrowRight");
  assert.equal(app.prefs.get("coldfox.extsidebar.width"), 240);
  assert.equal(win.document.documentElement.style["--extsb-w"], "240px");
});

test("a private window shows no extension sidebar", async () => {
  let { win, side } = await browser({ private: true, sidebars: ["a"], prefs: { "coldfox.extsidebar.open": "a" } });
  side.show("a");
  assert.equal(panels(win).length, 0);
  assert.equal(side.wanted, "");
});

test("the window has the parts the panel writes to", () => {
  let page = read("content/main.xhtml");
  for (let id of new Set(read("content/extsidebar.js").match(/extsb[-\w]*(?="\))/g))) {
    assert.ok(page.includes('id="' + id + '"'), id);
  }
});

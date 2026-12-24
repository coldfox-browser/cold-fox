/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Addresses that come from extensions, pages and other programs must never be opened
// with the browser's own rights. Run with: node --test coldfox/tests/
// The Gecko objects are stand-ins; only Cold Fox's own decisions are checked here.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const read = path => fs.readFileSync(new URL("../" + path, import.meta.url), "utf8");

// ---------- extensions ----------
function tabsApi() {
  let calls = [];
  let tab = { id: 1 };
  class ExtensionError extends Error {}
  let host = {
    newTab: (url, select, principal) => (calls.push({ op: "newTab", url, principal }), tab),
    load: (t, url, principal) => calls.push({ op: "load", url, principal }),
    selectTab() {},
  };
  let ctx = vm.createContext({
    ExtensionAPIPersistent: class {},
    EventManager: class { api() {} },
    ExtensionUtils: { ExtensionError },
    ChromeUtils: { importESModule: () => ({ ExtBridge: { host } }) },
    Ci: {},
    tabTracker: { activeTab: tab, getTab: () => tab },
  });
  vm.runInContext(read("content/ext-coldfox-tabs.js"), ctx);
  let api = new ctx.tabs();
  api.extension = { tabManager: { getWrapper: () => ({ convert: () => ({}) }) } };
  let base = "moz-extension://abc/";
  let context = {
    extension: api.extension,
    principal: { name: "the extension" },
    uri: { resolve: u => new URL(u, base).href },
    // What the engine answers for an extension: its own pages and the web, nothing else.
    checkLoadURL: u => u.startsWith(base) || /^https?:/.test(u),
  };
  return { tabs: api.getAPI(context).tabs, calls, context };
}

for (let url of ["chrome://coldfox/content/main.xhtml", "file:///C:/Users/me/secret.txt", "javascript:alert(document.cookie)"]) {
  test("an extension cannot open " + url.split(":")[0] + ": addresses", async () => {
    let { tabs, calls } = tabsApi();
    await assert.rejects(tabs.create({ url }), /Illegal URL/);
    await assert.rejects(tabs.update(1, { url }), /Illegal URL/);
    assert.deepEqual(calls, []);
  });
}

test("an extension's address is opened with the extension's rights", async () => {
  let { tabs, calls, context } = tabsApi();
  await tabs.create({ url: "options.html" });
  await tabs.update(1, { url: "https://example.com/" });
  assert.equal(calls[0].url, "moz-extension://abc/options.html");
  assert.equal(calls[0].principal, context.principal);
  assert.equal(calls[1].principal, context.principal);
});

// ---------- page context menu ----------
function menuFor(data) {
  let opened = [];
  let items = [];
  let noop = () => {};
  let window = { addEventListener: noop, mozInnerScreenX: 0, mozInnerScreenY: 0 };
  let ssm = {
    DISALLOW_SCRIPT: 8,
    DISALLOW_INHERIT_PRINCIPAL: 2,
    DONT_REPORT_ERRORS: 32,
    checkLoadURIWithPrincipal(principal, uri, flags) {
      if (!principal || !/^(https?|data):/.test(uri.spec) || (uri.spec.startsWith("data:") && flags & 2)) {
        throw new Error("denied");
      }
    },
  };
  let ctx = vm.createContext({
    window,
    ChromeUtils: { importESModule: () => ({ ColdFoxContextHook: {} }) },
    PRIVATE: false,
    Services: { scriptSecurityManager: ssm, io: { newURI: spec => ({ spec }) } },
  });
  vm.runInContext(read("content/ui.js"), ctx);
  ctx.showMenu = list => (items = list);
  ctx.newTab = (url, select, opts) => opened.push({ url, principal: opts?.principal });
  ctx.ColdFoxDownloads = { saveUrl: url => opened.push({ url }) };
  ctx.pageMenu({ browsingContext: { id: 1, top: { id: 1 } } }, { screenX: 0, screenY: 0, ...data });
  return { item: label => items.find(i => i.label === label), opened };
}

test("a page cannot make the menu open or save a file on this computer", () => {
  let m = menuFor({ linkURL: "file:///C:/Users/me/secret.txt", imageURL: "chrome://coldfox/content/x.png", principal: {} });
  for (let label of ["Open link in new tab", "Save link as file", "Bookmark link", "Open image in new tab", "Save image"]) {
    assert.equal(m.item(label).disabled, true, label);
  }
  assert.equal(m.item("Copy link address").disabled, undefined);
});

test("a normal link from a page opens with the page's rights", () => {
  let principal = { name: "the page" };
  let m = menuFor({ linkURL: "https://example.com/", principal });
  let item = m.item("Open link in new tab");
  assert.equal(item.disabled, false);
  item.action();
  assert.deepEqual(m.opened, [{ url: "https://example.com/", principal }]);
});

test("a data: link from a page can be saved, but not opened or bookmarked", () => {
  let m = menuFor({ linkURL: "data:text/csv,a%2Cb", principal: {} });
  assert.equal(m.item("Save link as file").disabled, false);
  assert.equal(m.item("Open link in new tab").disabled, true);
  assert.equal(m.item("Bookmark link").disabled, true);
});

test("a frame cannot make the menu act as another frame of the tab", async () => {
  let got = [];
  let window = { browsingContext: { id: 5 }, addEventListener() {} };
  globalThis.JSWindowActorParent ??= class {};
  globalThis.Cu = { getGlobalForObject: () => window };
  let { ColdFoxContextHook, ColdFoxContextParent } = await import("../components/ContextParent.sys.mjs");
  ColdFoxContextHook.onMenu = (browser, data) => got.push(data);
  let actor = new ColdFoxContextParent();
  actor.manager = { documentPrincipal: "the frame's" };
  actor.browsingContext = { id: 7, top: { embedderElement: { ownerDocument: { defaultView: window } } } };
  actor.receiveMessage({ name: "menu", data: { frame: 1, principal: "forged" } });
  assert.deepEqual(got, [{ frame: 7, principal: "the frame's" }]);
});

test("the address shown leaves out the name and password part", () => {
  let createExposableURI = uri => {
    let u = new URL(uri.spec);
    u.username = u.password = "";
    return { spec: u.href };
  };
  let shownUrl = vm.runInNewContext("(" + mainFunction("shownUrl") + ")", {
    Services: { io: { newURI: spec => ({ spec }), createExposableURI } },
  });
  assert.equal(shownUrl("https://bank.example:pw@evil.example/a@b"), "https://evil.example/a@b");
  assert.equal(shownUrl("https://evil.example/"), "https://evil.example/");
  assert.equal(shownUrl(undefined), "");
});

// ---------- links from other programs ----------
globalThis.ChromeUtils = { importESModule: () => ({}), generateQI: () => () => {} };
globalThis.Services = { catMan: { addCategoryEntry() {} } };
globalThis.Ci = {};
globalThis.dump = () => {};

// The windows that are open; "got" is what each was sent.
function fakeWindow(isPrivate, type = isPrivate ? "coldfox:private" : "coldfox:main") {
  let win = {
    type, got: [], browsingContext: { usePrivateBrowsing: isPrivate },
    focus() {},
    postMessage: m => win.got.push(...m.coldfoxOpenUrls),
  };
  return win;
}

async function openFromOutside(args, windows = [fakeWindow(false)], bridge = { opening: {} }) {
  let opened = [];
  globalThis.Services.wm = {
    getMostRecentWindow: type => windows.find(w => w.type === type) || null,
  };
  globalThis.Ci = { nsIMutableArray: "array", nsISupportsString: "string" };
  globalThis.Cc = {
    "@mozilla.org/array;1": { createInstance: () => Object.assign([], { appendElement(x) { this.push(x); } }) },
    "@mozilla.org/supports-string;1": { createInstance: () => ({}) },
  };
  globalThis.Services.ww = {
    openWindow: (parent, url, name, features, list) => {
      opened.push({ private: features.split(",").includes("private"), urls: list[0].data });
      return { closed: false };
    },
  };
  globalThis.Services.uriFixup = { getFixupURIInfo: a => ({ preferredURI: uriFor("https://" + a) }) };
  // The module registers the app's localization as it loads.
  globalThis.L10nRegistry = { getInstance: () => ({ hasSource: () => true }) };
  // files in the folder the program was started in
  globalThis.Services.io = { newFileURI: f => uriFor("file:///C:/cwd/" + encodeURIComponent(f.name)) };
  globalThis.ChromeUtils.importESModule = () => ({ ExtBridge: bridge });
  let { ColdFoxCommandLineHandler } = await import("../components/ColdFoxGlue.sys.mjs");
  new ColdFoxCommandLineHandler().handle({
    length: args.length,
    getArgument: i => args[i],
    // as the engine: "--x", "/x" and "--x=value" have become "-x" (and "value") by now
    findFlag: flag => args.indexOf("-" + flag),
    resolveFile: name => ({ name, isFile: () => name === "my #1 100%.html" }),
    // As the engine on Windows: only a backslash path is a path, "C:/x" is the scheme "c:".
    resolveURI: a => uriFor(/^[a-z]:\\/i.test(a) ? "file:///" + a.replaceAll("\\", "/")
      : /^[a-z][a-z0-9+.-]*:/i.test(a) ? a : "file:///C:/cwd/" + a),
  });
  return Object.assign(windows.flatMap(w => w.got), { opened });
}

function uriFor(spec) {
  return {
    spec,
    schemeIs: s => spec.startsWith(s + ":"),
    QueryInterface: () => ({ file: { exists: () => spec.endsWith("page.html") } }),
  };
}

test("other programs cannot open browser pages or scripts", async () => {
  let sent = await openFromOutside(["-osint", "-url", "chrome://coldfox/content/main.xhtml", "javascript:alert(1)", "about:config"]);
  assert.deepEqual([...sent], []);
});

test("other programs can open web addresses and files", async () => {
  let sent = await openFromOutside(["-osint", "-url", "https://example.com/", "page.html", "example.org"]);
  assert.deepEqual([...sent], ["https://example.com/", "file:///C:/cwd/page.html", "https://example.org"]);
});

test("a path written with forward slashes opens the file", async () => {
  let sent = await openFromOutside(["-osint", "-url", "C:/dir/page.html"]);
  assert.deepEqual([...sent], ["file:///C:/dir/page.html"]);
});

test("a file name with # and % given without its folder opens that file", async () => {
  assert.deepEqual([...await openFromOutside(["my #1 100%.html"])], ["file:///C:/cwd/my%20%231%20100%25.html"]);
});

test("-private-window never reaches a normal window", async () => {
  let normal = fakeWindow(false), hidden = fakeWindow(true);
  await openFromOutside(["-osint", "-private-window", "https://p.example/"], [normal, hidden]);
  assert.deepEqual([normal.got, hidden.got], [[], ["https://p.example/"]]);
  // none open: a private one is asked for, with or without an address
  for (let [args, urls] of [[["-private-window", "https://p.example/"], "https://p.example/"], [["-private-window"], ""]]) {
    normal = fakeWindow(false);
    let { opened } = await openFromOutside(args, [normal]);
    assert.deepEqual([normal.got, opened], [[], [{ private: true, urls }]]);
  }
});

test("links that arrive while the window opens go to that window, not to more windows", async () => {
  let bridge = { opening: {} };
  let first = await openFromOutside(["-url", "https://1.example/"], [], bridge);
  let second = await openFromOutside(["-url", "https://2.example/"], [], bridge);
  let third = await openFromOutside(["-url", "https://3.example/"], [], bridge);
  assert.deepEqual([first.opened.length, second.opened.length, third.opened.length], [1, 0, 0]);
  assert.deepEqual(bridge.opening.normal.links, ["https://2.example/", "https://3.example/"]);
  // a private one is another window
  assert.equal((await openFromOutside(["-private-window"], [], bridge)).opened.length, 1);
  // a window that was closed before it loaded does not swallow them
  bridge.opening.normal.window.closed = true;
  assert.equal((await openFromOutside(["-url", "https://4.example/"], [], bridge)).opened.length, 1);
});

test("a window takes the links that waited for it, once", () => {
  let bridge = { opening: { normal: { links: ["https://w.example/"] }, private: { links: ["https://p.example/"] } } };
  let window = { coldfoxLinks: ["https://later.example/"] };
  let ctx = vm.createContext({ window, PRIVATE: false, ExtBridge: bridge });
  let main = read("content/main.js").replace(/\r\n/g, "\n");
  let start = main.indexOf("const takeLinks");
  vm.runInContext(main.slice(start, main.indexOf("\n};", start) + 3).replace("const ", "var "), ctx);
  assert.deepEqual([...ctx.takeLinks()], ["https://w.example/", "https://later.example/"]);
  assert.deepEqual([...ctx.takeLinks()], []);
  assert.deepEqual(Object.keys(bridge.opening), ["private"]);
});

test("a normal link does not land in a private window that is still loading", async () => {
  let loading = fakeWindow(true, "coldfox:main");
  let { opened } = await openFromOutside(["-url", "https://n.example/"], [loading]);
  assert.deepEqual([loading.got, opened], [[], [{ private: false, urls: "https://n.example/" }]]);
});

// ---------- the first window ----------
test("a link that started Cold Fox reaches the first window", () => {
  let main = read("content/main.js");
  let source = main.slice(main.indexOf("function launchUrls("), main.indexOf("\n}", main.indexOf("function launchUrls(")) + 2);
  let launchUrls = vm.runInNewContext("(" + source + ")");
  // The engine turns the supports-string argument into a plain JavaScript string.
  assert.deepEqual([...launchUrls("https://a.example/\nhttps://b.example/?q=1|2")], ["https://a.example/", "https://b.example/?q=1|2"]);
  assert.deepEqual([...launchUrls({ data: "https://a.example/" })], ["https://a.example/"]);
  assert.deepEqual([...launchUrls("")], []);
  assert.deepEqual([...launchUrls(undefined)], []);
});

function mainFunction(name) {
  let main = read("content/main.js").replace(/\r\n/g, "\n");
  let start = main.search(new RegExp("(async )?function " + name + "\\("));
  return main.slice(start, main.indexOf("\n}", start) + 2);
}

test("a link does not throw away the tabs from last time", async () => {
  let run = async (startup, arg) => {
    let ctx = vm.createContext({
      getSetting: () => startup,
      startupUrls: async () => (startup === "restore" ? ["https://saved.example/"] : startup === "home" ? ["https://home.example/"] : []),
    });
    vm.runInContext(mainFunction("launchUrls") + mainFunction("firstUrls"), ctx);
    return [...(await ctx.firstUrls(arg, false))];
  };
  assert.deepEqual(await run("restore", "https://link.example/"), ["https://saved.example/", "https://link.example/"]);
  assert.deepEqual(await run("restore", ""), ["https://saved.example/"]);
  assert.deepEqual(await run("home", "https://link.example/"), ["https://link.example/"]);
  assert.deepEqual(await run("home", ""), ["https://home.example/"]);
  assert.deepEqual(await run("newtab", "https://link.example/"), ["https://link.example/"]);
});

// ---------- default browser registration ----------
const EXE = "C:\\Apps\\Cold Fox\\coldfox.exe";
const commandKey = id => "Software\\Classes\\" + id + "\\shell\\open\\command";

// The registry is a Map here; the real one is never touched.
function upgradeWith(entries) {
  let registry = new Map(Object.entries(entries));
  let writes = [];
  let ctx = vm.createContext({
    ChromeUtils: { importESModule: () => ({ AppConstants: { platform: "win" } }) },
    Services: { dirsvc: { get: () => ({ path: EXE }) } },
    Ci: {},
  });
  let api = vm.runInContext(read("content/defaultbrowser.js") + "\nColdFoxDefault", ctx);
  api._read = (path, name) => (name === "" ? registry.get(path) ?? null : null);
  api._write = (path, values) => {
    writes.push(path);
    registry.set(path, values[""]);
  };
  api.upgrade();
  return { registry, writes };
}

test("an old registration of this install gets -osint", () => {
  let old = '"' + EXE + '" "%1"';
  let { registry, writes } = upgradeWith({ [commandKey("ColdFoxHTML")]: old, [commandKey("ColdFoxURL")]: old });
  for (let id of ["ColdFoxHTML", "ColdFoxURL"]) {
    assert.equal(registry.get(commandKey(id)), '"' + EXE + '" -osint -url "%1"');
  }
  assert.deepEqual(writes, [commandKey("ColdFoxHTML"), commandKey("ColdFoxURL")]);
});

test("startup writes nothing for a missing, current or other install's registration", () => {
  for (let command of [null, '"' + EXE + '" -osint -url "%1"', '"D:\\Other\\coldfox.exe" "%1"']) {
    let entries = command ? { [commandKey("ColdFoxHTML")]: command, [commandKey("ColdFoxURL")]: command } : {};
    assert.deepEqual(upgradeWith(entries).writes, [], String(command));
  }
});

test("a private window that started Cold Fox does not count as the start", () => {
  let ExtBridge = {};
  let open = PRIVATE => {
    let window = {};
    let ctx = vm.createContext({ window, PRIVATE, ExtBridge, getSetting: () => false });
    vm.runInContext(mainFunction("clearDataIfAsked") + "\nclearDataIfAsked();", ctx);
    return !!window.coldfoxLaterWindow;
  };
  assert.deepEqual([open(true), open(false), open(false), open(true)], [false, false, true, true]);
});

test("registering writes a quoted command line and an icon, for this user only", () => {
  let written = {};
  let ctx = vm.createContext({
    ChromeUtils: { importESModule: () => ({ AppConstants: { platform: "win" } }) },
    Services: { dirsvc: { get: () => ({ path: EXE }) } },
    Ci: {},
  });
  let api = vm.runInContext(read("content/defaultbrowser.js") + "\nColdFoxDefault", ctx);
  api._write = (path, values) => (written[path] = { ...written[path], ...values }); // never the registry
  api.register();
  for (let id of ["ColdFoxHTML", "ColdFoxURL"]) {
    assert.equal(written[commandKey(id)][""], '"' + EXE + '" -osint -url "%1"');
  }
  let client = "Software\\Clients\\StartMenuInternet\\ColdFox";
  assert.equal(written[client + "\\Capabilities"].ApplicationIcon, EXE + ",0");
  assert.equal(written[client + "\\DefaultIcon"][""], EXE + ",0");
  assert.equal(written["Software\\RegisteredApplications"]["Cold Fox"], client + "\\Capabilities");
  assert.equal(written["Software\\Classes\\ColdFoxURL"]["URL Protocol"], "");
});

/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Extensions' right-click entries and keyboard shortcuts: what is shown, what an
// untrusted title or icon can do, and which keys an extension can have.
// Run with: node --test coldfox/tests/

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import * as lib from "../components/ExtMenus.sys.mjs";

const read = path => fs.readFileSync(new URL("../" + path, import.meta.url), "utf8");
const BASE = "moz-extension://1234/";

// ---------- titles and icons ----------
test("a title is one short line without direction tricks", () => {
  assert.equal(lib.cleanText("Save\u202Egnp.exe\n\tnow\u0007 "), "Savegnp.exe now");
  let long = lib.cleanText("x".repeat(500));
  assert.equal([...long].length, 64);
  assert.ok(long.endsWith("\u2026"));
});

test("access key marks are dropped and %s is the selected text", () => {
  assert.equal(lib.menuLabel("&Find && replace \"%s\"", "a\nb"), "Find & replace \"a b\"");
  assert.equal(lib.menuLabel("Look up %s", "$& $1"), "Look up $& $1");
  assert.ok([...lib.menuLabel("%s", "y".repeat(100))].length <= 32);
});

test("an icon can only come from the extension itself or be written into the address", () => {
  assert.equal(lib.iconUrl({ 16: "a.png", 32: "img/b.png", 128: "c.png" }, BASE), BASE + "img/b.png");
  assert.equal(lib.iconUrl({ 16: "data:image/png;base64,AA" }, BASE), "data:image/png;base64,AA");
  for (let bad of ["http://tracker.example/x.png", "//tracker.example/x.png", "file:///C:/x.png", "chrome://coldfox/content/x.svg", "javascript:alert(1)", "data:text/html,x", "moz-extension://other/x.png"]) {
    assert.equal(lib.iconUrl({ 16: bad }, BASE), "", bad);
  }
  assert.equal(lib.iconUrl(undefined, BASE), "");
});

// ---------- the entries ----------
const compile = patterns => ({ matches: url => patterns.some(p => url.startsWith(p.replace("*", ""))) });

function set(...items) {
  let menus = new lib.MenuSet(compile);
  items.forEach(i => menus.create(i));
  return menus;
}

const page = { pageUrl: "https://example.com/a", viewType: "tab" };
const labels = list => list.map(n => (n.sep ? "-" : n.label));

test("entries show in the contexts they ask for", () => {
  let menus = set(
    { title: "page", contexts: ["page"] },
    { title: "link", contexts: ["link"] },
    { title: "all" },
    { title: "tab", contexts: ["tab"] },
    { title: "button", contexts: ["browser_action"] },
    { title: "field", contexts: ["editable"] });
  assert.deepEqual(labels(menus.view(page)), ["page", "all"]);
  assert.deepEqual(labels(menus.view({ ...page, onLink: true, linkUrl: "https://x/" })), ["link", "all"]);
  assert.deepEqual(labels(menus.view({ ...page, onTab: true })), ["tab"]);
  assert.deepEqual(labels(menus.view({ ...page, onAction: true })), ["all", "button"]);
  assert.deepEqual(labels(menus.view({ ...page, onEditable: true })), ["all", "field"]);
});

test("URL patterns and hidden entries are respected", () => {
  let menus = set(
    { title: "here", documentUrlPatterns: ["https://example.com/*"] },
    { title: "elsewhere", documentUrlPatterns: ["https://other.example/*"] },
    { title: "pdf link", contexts: ["link"], targetUrlPatterns: ["https://files.example/*"] },
    { title: "gone", visible: false });
  assert.deepEqual(labels(menus.view(page)), ["here"]);
  assert.deepEqual(labels(menus.view({ ...page, onLink: true, linkUrl: "https://files.example/x" })), ["here", "pdf link"]);
});

test("separators only stand between shown entries", () => {
  let menus = set({ type: "separator" }, { title: "a" }, { type: "separator" }, { title: "b", contexts: ["link"] }, { type: "separator" });
  assert.deepEqual(labels(menus.view(page)), ["a"]);
  assert.deepEqual(labels(menus.view({ ...page, onLink: true })), ["a", "-", "b"]);
});

test("submenus, moves and removal", () => {
  let menus = set({ id: "a", title: "A", contexts: ["page"] }, { id: "b", title: "B", parentId: "a" }, { id: "c", title: "C" });
  assert.deepEqual(menus.view(page)[0].children.map(n => n.label), ["B"]); // contexts come from the parent
  assert.throws(() => menus.update("a", { parentId: "b" }), /ancestor/);
  assert.throws(() => menus.create({ id: "c", title: "again" }), /already exists/);
  assert.throws(() => menus.create({ title: "lost", parentId: "nope" }), /Cannot find/);
  menus.update("c", { parentId: "b" });
  assert.deepEqual(labels(menus.view(page)), ["A"]);
  assert.deepEqual(menus.remove("a"), ["a", "b", "c"]);
  assert.equal(menus.items.size, 0);
});

test("check marks and radio groups", () => {
  let menus = set({ id: "x", title: "x", type: "checkbox" }, { id: "r1", title: "1", type: "radio", checked: true }, { id: "r2", title: "2", type: "radio" });
  assert.equal(menus.click("x").wasChecked, false);
  assert.equal(menus.get("x").checked, true);
  menus.click("r2");
  assert.deepEqual([menus.get("r1").checked, menus.get("r2").checked, menus.get("x").checked], [false, true, true]);
});

test("one extension cannot fill the browser with entries", () => {
  let menus = set();
  for (let i = 0; i < 1000; i++) {
    menus.create({ title: "e" });
  }
  assert.throws(() => menus.create({ title: "one more" }), /Too many/);
});

// ---------- shortcuts ----------
const key = (k, code, mods = "") => lib.shortcutFromEvent({ key: k, code, ctrlKey: mods.includes("c"), altKey: mods.includes("a"), shiftKey: mods.includes("s"), metaKey: mods.includes("m") });

test("key presses are read the way manifests write them", () => {
  assert.equal(key("H", "KeyH", "as"), "Alt+Shift+H");
  assert.equal(key("y", "KeyY", "cs"), "Ctrl+Shift+Y");
  assert.equal(key("!", "Digit1", "cs"), "Ctrl+Shift+1");
  assert.equal(key(",", "Comma", "a"), "Alt+Comma");
  assert.equal(key("ArrowUp", "ArrowUp", "c"), "Ctrl+Up");
  assert.equal(key("F8", "F8"), "F8");
  assert.equal(key("\u0444", "KeyA", "a"), "Alt+A"); // a Cyrillic layout
  assert.equal(lib.normalizeShortcut("Shift+Ctrl+y"), "Ctrl+Shift+Y");
});

test("typing, AltGr, editing and Windows keys never reach an extension", () => {
  assert.equal(key("h", "KeyH"), "");
  assert.equal(key("H", "KeyH", "s"), "");
  assert.equal(key("\u0105", "KeyA", "ca"), ""); // AltGr+A on a Polish keyboard
  assert.equal(key("h", "KeyH", "m"), "");
  for (let [k, mods] of [["c", "c"], ["v", "c"], ["x", "c"], ["a", "c"], ["z", "c"], ["y", "c"], ["v", "cs"], ["F4", "a"], [" ", "a"]]) {
    assert.equal(key(k, "Key" + k.toUpperCase(), mods), "", mods + "+" + k);
  }
});

test("the extension that came first keeps a shortcut", () => {
  let commands = new Map([
    ["one", new Map([["go", { shortcut: "Ctrl+Shift+Y" }], ["none", { shortcut: "" }]])],
    ["two", new Map([["too", { shortcut: "Shift+Ctrl+Y" }]])],
  ]);
  assert.deepEqual(lib.findCommand(commands, "Ctrl+Shift+Y"), { extensionId: "one", name: "go" });
  assert.equal(lib.findCommand(commands, ""), null);
});

test("Cold Fox's own shortcuts come before an extension's", () => {
  let asked = [];
  let done = [];
  let ctx = vm.createContext({
    window: { addEventListener() {} },
    ChromeUtils: { importESModule: () => ({ ColdFoxContextHook: {} }) },
    ColdFoxExt: { key: e => asked.push(e.key) > 0 },
    $: () => ({ hidden: true }),
  });
  vm.runInContext(read("content/ui.js"), ctx);
  ctx.newTab = () => done.push("tab");
  ctx.$ = () => ({ hidden: true, focus() {} });
  let press = (k, mods) => ctx.onKey({ key: k, ctrlKey: false, altKey: false, shiftKey: false, target: {}, preventDefault() {}, stopPropagation() {}, ...mods });
  press("t", { ctrlKey: true });
  assert.deepEqual([done, asked], [["tab"], []]);
  press("H", { altKey: true, shiftKey: true });
  assert.deepEqual(asked, ["H"]);
});

// ---------- the window's side ----------
function windowSide(providers, { private: isPrivate = false } = {}) {
  let ctx = vm.createContext({
    PRIVATE: isPrivate,
    console,
    window: { addEventListener() {} },
    ChromeUtils: { importESModule: () => lib },
    ExtBridge: { menus: new Map(providers.map(p => [p.id, p])), commands: new Map() },
  });
  vm.runInContext(read("content/extmenus.js"), ctx);
  return ctx.ColdFoxExt;
}

const provider = (id, ...titles) => ({ id, name: id, icon: "", view: c => set(...titles.map(title => ({ title, contexts: ["all"] }))).view(c) });

test("one entry stands by itself, marked; more go under the extension's name", () => {
  let ext = windowSide([provider("solo", "a"), provider("many", "b", "c")]);
  let [solo, many] = ext.items(page);
  assert.equal(solo.label, "a");
  assert.equal(solo.letter, "S");
  assert.equal(solo.title, "solo");
  assert.equal(many.label, "many");
  assert.deepEqual(Array.from(many.sub, n => n.label), ["b", "c"]);
  assert.deepEqual(Array.from(ext.items({ ...page, onAction: true, extensionId: "many" }), n => n.label), ["b", "c"]);
});

test("private windows get no entries and no shortcuts", () => {
  let ext = windowSide([provider("solo", "a")], { private: true });
  assert.equal(ext.items(page).length, 0);
  assert.equal(ext.key({ key: "H", altKey: true }), false);
});

// ---------- registration ----------
test("every file the extension glue names is packed, and named where a restart finds it", () => {
  let jar = read("content/jar.mn");
  let named = read("components/extensions-coldfox.manifest") + read("content/ext-coldfox.json") + read("content/ext-coldfox-child.js");
  let files = [...named.matchAll(/chrome:\/\/coldfox\/content\/([\w\/.-]+)/g)].map(m => m[1]);
  assert.ok(files.includes("ext-coldfox-menus.js") && files.includes("ext-coldfox.js"));
  for (let file of files) {
    assert.ok(jar.includes("content/coldfox/" + file + " "), file + " is missing in jar.mn");
  }
  assert.match(read("components/moz.build"), /EXTRA_COMPONENTS \+= \["extensions-coldfox\.manifest"\]/);
});

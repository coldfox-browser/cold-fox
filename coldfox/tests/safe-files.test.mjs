/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// A damaged, cut short or locked file in the profile is never written over unless
// a copy of it is kept. Run with: node coldfox/tests/run.mjs safe
// session.json and pinned.json run through the real window scripts (lib/browser.mjs);
// the site icons and the store use their real modules on a Map instead of files.

import test from "node:test";
import assert from "node:assert/strict";
import { App } from "./lib/browser.mjs";

const RESTORE = { "coldfox.startup": "restore" };
const A = "https://a.example/", B = "https://b.example/", C = "https://c.example/";
const START = "chrome://coldfox-newtab/content/newtab.html";
const DAMAGED = ['{"windows":[[{"url":"https://precious.example/"', "", "   ", "\0\0\0\0\0\0", "null", "5", '"text"', "{}", '{"windows":5}', '{"windows":{}}'];

const copies = (app, name, why) => app.names().filter(n => n.startsWith(name + why));
const textOf = (app, name) => app.files.get("profile/" + name);
const windowUrls = app => app.saved("session.json").windows.map(w => w.map(t => t.url));
const pins = win => Array.from(win.tabs).filter(t => t.pinned).map(t => t.url);

// ----- session.json -----

test("a damaged session file is kept as a copy before the new one is written", async () => {
  for (let prefs of [RESTORE, {}]) {
    for (let damaged of DAMAGED) {
      let app = new App({ prefs, files: { "session.json": damaged } });
      let win = await app.open();
      win.run(`newTab("${A}")`);
      await app.tick(6000);
      assert.deepEqual(windowUrls(app), [[A]]);
      let kept = copies(app, "session.json", ".broken-");
      assert.ok(kept.length, "no copy of " + JSON.stringify(damaged));
      assert.equal(textOf(app, kept[0]), damaged);
    }
  }
});

test("a session file with some unusable parts gives the rest and keeps a copy", async () => {
  for (let [saved, urls] of [
    ['{"windows":[[{"url":"https://a.example/"},{"title":"lost"}]]}', [A]],
    ['{"windows":[[{"url":"https://a.example/"}],"lost"]}', [A]],
    ['["https://a.example/", 7]', [A]],
  ]) {
    let app = new App({ prefs: RESTORE, files: { "session.json": saved } });
    let win = await app.open();
    assert.deepEqual(win.urls(), urls, saved);
    await app.quit();
    let [kept] = copies(app, "session.json", ".broken-");
    assert.equal(textOf(app, kept), saved);
  }
});

test("a sound session file leaves no copies behind", async () => {
  let app = new App({ prefs: RESTORE, files: { "session.json": { windows: [[{ url: A }]] } } });
  let win = await app.open();
  win.run(`newTab("${B}")`);
  await app.quit();
  assert.deepEqual(windowUrls(app), [[A, B]]);
  assert.deepEqual(app.names(), ["pinned.json", "session.json"]);
});

test("a session file that stays locked is left alone, and kept aside once it is free", async () => {
  let saved = '{"windows":[[{"url":"https://a.example/"}]]}';
  let app = new App({ prefs: RESTORE, files: { "session.json": saved } });
  app.locked.add("profile/session.json");
  let opening = app.open();
  for (let i = 0; i < 10; i++) {
    await app.clock.tick(300);
  }
  let win = await opening;
  assert.deepEqual(win.urls(), [START]);
  win.run(`newTab("${B}")`);
  await app.tick(20000);
  assert.equal(textOf(app, "session.json"), saved);

  app.locked.clear();
  await app.tick(6000); // nothing changed since: the failed write is tried again anyway
  assert.deepEqual(windowUrls(app), [[B]]);
  let [kept] = copies(app, "session.json", ".unread-");
  assert.equal(textOf(app, kept), saved);
});

test("a session file locked for a moment still brings the tabs back", async () => {
  let app = new App({ prefs: RESTORE, files: { "session.json": { windows: [[{ url: A }]] } } });
  app.locked.add("profile/session.json");
  let opening = app.open();
  await app.clock.tick(300);
  app.locked.clear();
  await app.clock.tick(300);
  let win = await opening;
  assert.deepEqual(win.urls(), [A]);
});

test("nothing is written over a damaged session file that cannot be copied", async () => {
  let app = new App({ prefs: RESTORE, files: { "session.json": "{" } });
  app.noCopies = true;
  let win = await app.open();
  win.run(`newTab("${A}")`);
  await app.tick(20000);
  assert.equal(textOf(app, "session.json"), "{");
  app.noCopies = false;
  await app.tick(6000);
  assert.deepEqual(windowUrls(app), [[A]]);
  assert.equal(textOf(app, copies(app, "session.json", ".broken-")[0]), "{");
});

// ----- pinned.json -----

test("a damaged list of pinned tabs is kept as a copy before the new one is written", async () => {
  for (let damaged of ['[{"url":"https://precious.example/"', "", "null", "{}", '"text"', '[{"url":"https://a.example/"},{"url":5}]']) {
    let app = new App({ files: { "pinned.json": damaged } });
    let win = await app.open({ urls: [B] });
    win.run("pinTab(selected, true)");
    await app.quit();
    assert.ok(app.saved("pinned.json").some(p => p.url === B), damaged);
    let [kept] = copies(app, "pinned.json", ".broken-");
    assert.equal(textOf(app, kept), damaged);
  }
});

test("a locked list of pinned tabs is not written over, and they come back once it is free", async () => {
  let saved = '[{"url":"https://a.example/","title":"A"}]';
  let app = new App({ files: { "pinned.json": saved } });
  app.locked.add("profile/pinned.json");
  let first = await app.open();
  let second = await app.open();
  second.run(`newTab("${B}"); pinTab(selected, true);`);
  await app.tick(20000);
  assert.equal(textOf(app, "pinned.json"), saved);
  assert.deepEqual(pins(first), []);

  app.locked.clear();
  await app.tick(12000);
  assert.deepEqual(app.windows.flatMap(pins).sort(), [A, B]);
  assert.deepEqual(app.saved("pinned.json").map(p => p.url).sort(), [A, B]);
  assert.deepEqual(copies(app, "pinned.json", "."), []);
});

test("quitting while the list of pinned tabs is locked leaves it as it was", async () => {
  let saved = '[{"url":"https://a.example/","title":"A"}]';
  let app = new App({ files: { "pinned.json": saved } });
  app.locked.add("profile/pinned.json");
  let win = await app.open({ urls: [C] });
  win.run("pinTab(selected, true)");
  await app.quit();
  assert.equal(textOf(app, "pinned.json"), saved);
});

test("clearing browsing data removes the copies put aside", async () => {
  let app = new App({ prefs: RESTORE, files: { "session.json": "{", "pinned.json": "[" } });
  let win = await app.open();
  win.run(`newTab("${A}")`);
  await app.tick(6000);
  assert.equal(copies(app, "session.json", ".broken-").length, 1);
  assert.equal(copies(app, "pinned.json", ".broken-").length, 1);

  let load = win.context.ChromeUtils.importESModule;
  win.context.ChromeUtils.importESModule = url => {
    if (url.includes("ColdFoxIconParent")) {
      return { IconStore: { clear: async () => {} } };
    }
    return url.includes("FormHistory") ? { FormHistory: { update: async () => {} } } : load(url);
  };
  win.context.Services.prompt.confirm = () => true;
  let cleared = 0;
  win.context.Services.clearData = { deleteData: flags => (cleared |= flags) };
  win.context.Ci.nsIClearDataService = { CLEAR_COOKIES: 1, CLEAR_DOM_QUOTA: 2, CLEAR_ALL_CACHES: 4, CLEAR_DOWNLOADS: 8 };
  win.run("ColdFoxStore.clearHistory = () => {}");
  win.run("clearBrowsingData()");
  await app.settle();
  assert.deepEqual(copies(app, "session.json", "."), []);
  assert.deepEqual(copies(app, "pinned.json", "."), []);
  assert.ok(textOf(app, "session.json"));
  assert.ok(cleared & 8, "the list of downloads goes too");
});

// ----- the modules on their own -----

let files, held, writes, SafeFile, n = 0;
const free = path => {
  if (held.has(path)) {
    throw new Error("NotReadableError: " + path + " is in use");
  }
};
const disk = {
  exists: async path => files.has(path),
  read: async path => {
    free(path);
    return new TextEncoder().encode(files.get(path));
  },
  writeUTF8: async (path, text, options) => {
    free(path);
    writes.push({ path, options });
    files.set(path, text);
  },
  writeJSON: async (path, value) => files.set(path, JSON.stringify(value)),
  copy: async (from, to) => {
    free(from);
    files.set(to, files.get(from));
  },
  getChildren: async () => [...files.keys()],
  remove: async path => files.delete(path),
};
globalThis.JSWindowActorParent = class {};
globalThis.Services = { wm: { getMostRecentWindow: () => null } };
globalThis.ChromeUtils = {
  importESModule: () => ({ SafeFile, setTimeout, clearTimeout, AsyncShutdown: { profileBeforeChange: { addBlocker() {} } } }),
};

// Fresh modules on a fresh profile, as after a start of the browser.
async function start(t, initial = {}, locked = []) {
  globalThis.IOUtils = disk;
  globalThis.PathUtils = { profileDir: "profile", join: (...parts) => parts.join("/"), filename: path => path.split("/").pop() };
  t.mock.method(console, "error", () => {});
  files = new Map(Object.entries(initial));
  held = new Set(locked);
  writes = [];
  n++;
  ({ SafeFile } = await import("../components/SafeFile.sys.mjs?safe" + n));
}
const icons = async () => (await import("../components/ColdFoxIconParent.sys.mjs?safe" + n)).IconStore;
const broken = name => [...files.keys()].filter(k => k.startsWith("profile/" + name + ".broken-"));
const ICON = "data:image/png;base64,AAAA";
const ICONS = "profile/site-icons.json";

test("writes go through a second file and are flushed to the disk", async t => {
  await start(t);
  await SafeFile.write("profile/x.json", "[]", x => x);
  assert.deepEqual(writes, [{ path: "profile/x.json", options: { tmpPath: "profile/x.json.tmp", flush: true } }]);
});

test("writes that wait for the first look put the newest text on the disk", async t => {
  await start(t, { "profile/x.json": "{" });
  await Promise.all(["[1]", "[2]", "[3]"].map(text => SafeFile.write("profile/x.json", text, x => x)));
  assert.equal(files.get("profile/x.json"), "[3]");
  assert.equal(broken("x.json").length, 1);
  assert.equal(files.get(broken("x.json")[0]), "{");
});

test("damaged site icons are kept as a copy before new ones are saved", async t => {
  for (let damaged of ['{"https://a.example":"data:image/png;', "", "null", "[1,2]", '"text"', '{"https://a.example":7}']) {
    await start(t, { [ICONS]: damaged });
    let store = await icons();
    await store.set("https://b.example", ICON);
    assert.deepEqual(JSON.parse(files.get(ICONS)), { "https://b.example": ICON }, damaged);
    assert.equal(files.get(broken("site-icons.json")[0]), damaged);
  }
});

test("locked site icons are not written over", async t => {
  let saved = JSON.stringify({ "https://a.example": ICON });
  await start(t, { [ICONS]: saved }, [ICONS]);
  let store = await icons();
  await store.set("https://b.example", ICON);
  assert.equal(await store.get("https://a.example/page"), undefined);
  assert.equal(files.get(ICONS), saved);
  held.clear();
  await store.set("https://b.example", ICON);
  assert.deepEqual(Object.keys(JSON.parse(files.get(ICONS))), ["https://a.example", "https://b.example"]);
});

const copiesOf = name => [...files.keys()].filter(k => k.startsWith("profile/" + name + "."));

test("a file that was unread when its copies were removed is not put aside afterwards", async t => {
  await start(t, { "profile/x.json": '["old"]' }, ["profile/x.json"]);
  await SafeFile.read("profile/x.json", x => x);
  held.clear();
  await SafeFile.removeCopies("profile/x.json");
  await SafeFile.write("profile/x.json", '["new"]', x => x);
  assert.deepEqual(copiesOf("x.json"), []);
  assert.equal(files.get("profile/x.json"), '["new"]');
});

test("copies removed while a first write is putting one aside stay removed", async t => {
  for (let [old, unreadable] of [["{", false], ['["old"]', true]]) {
    await start(t, { "profile/x.json": old }, unreadable ? ["profile/x.json"] : []);
    if (unreadable) {
      await SafeFile.read("profile/x.json", x => x);
      held.clear();
    }
    let release, started;
    let copying = new Promise(resolve => (started = resolve));
    globalThis.IOUtils = { ...disk, copy: async (from, to) => {
      started();
      await new Promise(resolve => (release = resolve));
      await disk.copy(from, to);
    } };
    let write = SafeFile.write("profile/x.json", '["new"]', x => x);
    await copying;
    let removed = SafeFile.removeCopies("profile/x.json");
    await new Promise(resolve => setImmediate(resolve));
    release();
    await Promise.all([write, removed]);
    assert.deepEqual(copiesOf("x.json"), [], old);
    assert.equal(files.get("profile/x.json"), '["new"]');
  }
});

test("clearing the site icons leaves no copy of them", async t => {
  await start(t, { [ICONS]: "{", [ICONS + ".unread-1"]: "{}" });
  let store = await icons();
  await store.set("https://b.example", ICON);
  await store.clear();
  assert.deepEqual([...files], [[ICONS, "{}"]]);
});

test("entries the store cannot use are kept in a copy", async t => {
  let saved = {
    "profile/bookmarks.json": '[{"url":"https://a.example/","title":5},{"title":"no address"}]',
    "profile/history.json": '[null]',
    "profile/folders.json": '["Work",7]',
  };
  await start(t, saved);
  let { ColdFoxStore } = await import("../components/Store.sys.mjs?safe" + n);
  await ColdFoxStore.load();
  for (let [path, text] of Object.entries(saved)) {
    assert.equal(files.get(broken(path.slice("profile/".length))[0]), text);
  }
  assert.deepEqual(ColdFoxStore.folders, ["Work"]);
  assert.equal(ColdFoxStore.search("a.example").length, 1, "a title that is not text does not break the search");
});

/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Bookmarks and history must not get lost. Run with: node --test coldfox/tests/
// The Gecko objects are stand-ins backed by a Map instead of files. A path in
// `held` cannot be read or replaced, as when another program has it open.

import test from "node:test";
import assert from "node:assert/strict";

let files, writes, blockers, held;
const free = path => {
  if (held.has(path)) {
    throw new Error("NotReadableError: " + path + " is in use");
  }
};
let SafeFile;
globalThis.ChromeUtils = {
  importESModule: () => ({
    SafeFile,
    setTimeout,
    clearTimeout,
    AsyncShutdown: { profileBeforeChange: { addBlocker: (name, fn) => blockers.push(fn) } },
  }),
};
globalThis.PathUtils = { profileDir: "profile", join: (...parts) => parts.join("/"), filename: path => path.split("/").pop() };
globalThis.Services = { wm: { getMostRecentWindow: () => null } };
globalThis.IOUtils = {
  exists: async path => files.has(path),
  read: async path => {
    free(path);
    return new TextEncoder().encode(files.get(path));
  },
  // As the real one does with tmpPath: the second file first, then it replaces the first.
  writeJSON: async (path, value, options) => {
    writes.push({ path, options });
    files.set(options.tmpPath, JSON.stringify(value));
    free(path);
    files.set(path, files.get(options.tmpPath));
    files.delete(options.tmpPath);
  },
  copy: async (from, to) => {
    free(from);
    files.set(to, files.get(from));
  },
  getChildren: async dir => [...files.keys()].filter(k => k.startsWith(dir + "/")),
  remove: async path => files.delete(path),
};

// A fresh copy of the module, as after a restart of the browser.
let n = 0;
async function start(initial = {}, locked = []) {
  files = new Map(Object.entries(initial));
  held = new Set(locked);
  writes = [];
  blockers = [];
  ({ SafeFile } = await import("../components/SafeFile.sys.mjs?" + n));
  let { ColdFoxStore } = await import("../components/Store.sys.mjs?" + n++);
  await ColdFoxStore.load();
  return ColdFoxStore;
}
const saved = name => JSON.parse(files.get("profile/" + name));
const urls = name => saved(name).map(x => x.url);

// For tests of the save timers and of errors that are expected.
function quiet(t) {
  t.mock.method(console, "error", () => {});
}
const settle = () => new Promise(resolve => setImmediate(resolve));
async function later(t, ms) {
  t.mock.timers.tick(ms);
  for (let i = 0; i < 5; i++) {
    await settle();
  }
}
const OLD = {
  "profile/bookmarks.json": '[{"url": "https://precious.example/", "title": "P"}]',
  "profile/history.json": '[{"url": "https://old.example/", "title": "O", "time": 1}]',
};

test("what is still waiting to be written is written when the browser closes", async () => {
  let store = await start();
  store.toggleBookmark("A", "https://a.example/");
  store.recordVisit("https://b.example/", "B");
  assert.equal(writes.length, 0);
  await Promise.all(blockers.map(fn => fn()));
  assert.equal(saved("bookmarks.json")[0].url, "https://a.example/");
  assert.equal(saved("history.json")[0].url, "https://b.example/");
  assert.ok(writes.every(w => w.options.tmpPath === w.path + ".tmp"), "written through a second file");
});

test("a damaged file is kept as a copy before anything is saved over it", async () => {
  let damaged = '[{"url": "https://precious.example/", "tit';
  let error = console.error;
  console.error = () => {};
  let store = await start({ "profile/bookmarks.json": damaged });
  console.error = error;
  store.toggleBookmark("A", "https://a.example/");
  await store.flush();
  let copy = [...files.keys()].find(k => k.startsWith("profile/bookmarks.json.broken-"));
  assert.equal(files.get(copy), damaged);
});

test("loading twice, as a second window does, keeps changes not yet saved", async () => {
  let store = await start({ "profile/bookmarks.json": "[]" });
  store.toggleBookmark("A", "https://a.example/");
  await store.load();
  assert.equal(store.bookmarks.length, 1);
  assert.equal(blockers.length, 1);
  await store.flush();
});

test("entries without an address are left out instead of breaking search", async () => {
  let store = await start({ "profile/bookmarks.json": '[null, {"title": "no address"}, {"title": "A", "url": "https://a.example/"}]' });
  assert.deepEqual(store.search("a.example").map(x => x.url), ["https://a.example/"]);
});

test("clearing history reaches the disk", async () => {
  let store = await start({ "profile/history.json": '[{"url": "https://a.example/", "title": "A"}]' });
  store.clearHistory();
  await store.flush();
  assert.deepEqual(saved("history.json"), []);
});

test("files that could not be read at startup are not written over", async t => {
  quiet(t);
  let store = await start(OLD, Object.keys(OLD));
  store.toggleBookmark("A", "https://a.example/");
  store.recordVisit("https://b.example/", "B");
  await store.flush();
  assert.equal(writes.length, 0);
  held.clear();
  await store.flush();
  assert.deepEqual(urls("bookmarks.json"), ["https://a.example/", "https://precious.example/"]);
  assert.deepEqual(urls("history.json"), ["https://b.example/", "https://old.example/"]);
});

test("a file locked at startup is read once it is free, without any change", async t => {
  quiet(t);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let store = await start(OLD, ["profile/bookmarks.json"]);
  assert.equal(store.bookmarks.length, 0);
  held.clear();
  await later(t, 5000);
  assert.equal(store.bookmarks[0]?.url, "https://precious.example/");
});

test("a damaged file that cannot be copied is not written over", async t => {
  quiet(t);
  let copy = IOUtils.copy;
  t.after(() => (IOUtils.copy = copy));
  IOUtils.copy = async () => {
    throw new Error("disk full");
  };
  let store = await start({ "profile/bookmarks.json": "[{" });
  store.toggleBookmark("A", "https://a.example/");
  await store.flush();
  assert.equal(files.get("profile/bookmarks.json"), "[{");
});

test("a save that fails is tried again", async t => {
  quiet(t);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let store = await start({ "profile/bookmarks.json": "[]" });
  store.toggleBookmark("A", "https://a.example/");
  held.add("profile/bookmarks.json");
  await later(t, 1500);
  held.clear();
  await later(t, 5000);
  assert.deepEqual(urls("bookmarks.json"), ["https://a.example/"]);
});

test("closing the browser tries a failed save again", async t => {
  quiet(t);
  let store = await start({ "profile/bookmarks.json": "[]" });
  store.toggleBookmark("A", "https://a.example/");
  held.add("profile/bookmarks.json");
  setTimeout(() => held.clear(), 100);
  await store.flush();
  assert.deepEqual(urls("bookmarks.json"), ["https://a.example/"]);
});

test("steady browsing does not put the history save off", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let store = await start();
  for (let i = 0; i < 4; i++) {
    store.recordVisit("https://spa.example/?" + i, "spa");
    await later(t, 1000);
  }
  assert.ok(writes.length >= 2, "written while visits keep coming: " + writes.length);
  await store.flush();
});

test("saves are forced to the disk", async () => {
  let store = await start();
  store.toggleBookmark("A", "https://a.example/");
  await store.flush();
  assert.equal(writes[0].options.flush, true);
});

test("clearing history also removes old copies of it", async () => {
  let store = await start({
    ...OLD,
    "profile/history.json.broken-1": "old history",
    "profile/history.json.tmp": "old history",
    "profile/bookmarks.json.broken-1": "old bookmarks",
  });
  store.clearHistory();
  await store.flush();
  assert.deepEqual([...files.keys()].sort(), ["profile/bookmarks.json", "profile/bookmarks.json.broken-1", "profile/history.json"]);
  assert.deepEqual(saved("history.json"), []);
});

test("history cleared while its file is locked does not come back", async t => {
  quiet(t);
  let store = await start(OLD, ["profile/history.json"]);
  store.clearHistory();
  held.clear();
  await store.flush();
  assert.deepEqual(saved("history.json"), []);
});

const SEED = JSON.stringify([
  { title: "A", url: "https://a.example/", folder: "" },
  { title: "W1", url: "https://w1.example/", folder: "Work" },
  { title: "W2", url: "https://w2.example/", folder: "Work" },
  { title: "B", url: "https://b.example/" }, // saved without a folder at all
]);
const folderList = store => store.bookmarks.map(b => b.url.slice(8, -9) + ":" + store.folderOf(b));

test("a bookmarks file from before folders loads as it is and is not rewritten", async () => {
  let store = await start({ "profile/bookmarks.json": SEED });
  assert.deepEqual(JSON.parse(JSON.stringify(store.bookmarks)), JSON.parse(SEED));
  assert.deepEqual(store.folderNames(), ["Work"]);
  await store.flush();
  assert.equal(writes.length, 0);
  assert.equal(files.get("profile/bookmarks.json"), SEED);
});

test("folders are created, renamed, moved and deleted without losing bookmarks", async () => {
  let store = await start({ "profile/bookmarks.json": SEED });
  assert.equal(store.createFolder(" Later "), true);
  assert.equal(store.createFolder("Work"), false, "taken");
  assert.equal(store.createFolder("  "), false, "empty");
  assert.equal(store.renameFolder("Later", "Work"), false, "taken");
  assert.equal(store.renameFolder("Work", "Job"), true);
  store.moveFolder("Later", "Job");
  assert.deepEqual(store.folderNames(), ["Later", "Job"]);
  store.moveFolder("Later", null);
  assert.deepEqual(store.folderNames(), ["Job", "Later"]);
  await store.flush();
  assert.deepEqual(saved("folders.json"), ["Job", "Later"]);
  assert.deepEqual(saved("bookmarks.json").map(b => b.folder), ["", "Job", "Job", undefined]);
  assert.equal(store.deleteFolder("Job"), 2);
  await store.flush();
  assert.deepEqual(saved("folders.json"), ["Later"]);
  assert.deepEqual(folderList(store), ["a:", "w1:", "w2:", "b:"]);
  assert.equal(saved("bookmarks.json").length, 4);
});

test("bookmarks are reordered and moved between folders, and the order is saved", async () => {
  let store = await start({ "profile/bookmarks.json": SEED });
  store.moveBookmark("https://w2.example/", "Work", "https://w1.example/");
  store.moveBookmark("https://a.example/", "Work", null);
  store.moveBookmark("https://b.example/", "", "https://w2.example/");
  assert.equal(store.moveBookmark("https://b.example/", "Gone", null), false, "no such folder");
  assert.equal(store.moveBookmark("https://gone.example/", "", null), false, "no such bookmark");
  await store.flush();
  let again = await start(Object.fromEntries(files));
  assert.deepEqual(folderList(again), ["b:", "w2:Work", "w1:Work", "a:Work"]);
});

test("a folder stays when its last bookmark leaves it", async () => {
  let store = await start({ "profile/bookmarks.json": SEED });
  store.moveBookmark("https://w1.example/", "", null);
  store.removeBookmark("https://w2.example/");
  assert.deepEqual(store.folderNames(), ["Work"]);
  await store.flush();
  assert.deepEqual(saved("folders.json"), ["Work"]);
});

test("folders that only an import knows about show up", async () => {
  let store = await start({ "profile/folders.json": '["Mine"]' });
  store.merge("bookmarks", [{ title: "N", url: "https://n.example/", folder: "News" }]);
  assert.deepEqual(store.folderNames(), ["Mine", "News"]);
  await store.flush();
});

test("a locked folder list is not written over", async t => {
  quiet(t);
  let store = await start({ "profile/folders.json": '["Old"]' }, ["profile/folders.json"]);
  store.createFolder("New");
  await store.flush();
  assert.equal(files.get("profile/folders.json"), '["Old"]');
  held.clear();
  await store.flush();
  assert.deepEqual(saved("folders.json"), ["New", "Old"]);
});

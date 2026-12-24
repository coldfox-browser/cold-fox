/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Bookmarks and history must not get lost. Run with: node --test coldfox/tests/
// The Gecko objects are stand-ins backed by a Map instead of files.

import test from "node:test";
import assert from "node:assert/strict";

let files, writes, blockers;
globalThis.ChromeUtils = {
  importESModule: () => ({
    setTimeout,
    clearTimeout,
    AsyncShutdown: { profileBeforeChange: { addBlocker: (name, fn) => blockers.push(fn) } },
  }),
};
globalThis.PathUtils = { profileDir: "profile", join: (...parts) => parts.join("/") };
globalThis.Services = { wm: { getMostRecentWindow: () => null } };
globalThis.IOUtils = {
  exists: async path => files.has(path),
  readJSON: async path => JSON.parse(files.get(path)),
  writeJSON: async (path, value, options) => {
    writes.push({ path, options });
    files.set(path, JSON.stringify(value));
  },
  copy: async (from, to) => files.set(to, files.get(from)),
};

// A fresh copy of the module, as after a restart of the browser.
let n = 0;
async function start(initial = {}) {
  files = new Map(Object.entries(initial));
  writes = [];
  blockers = [];
  let { ColdFoxStore } = await import("../components/Store.sys.mjs?" + n++);
  await ColdFoxStore.load();
  return ColdFoxStore;
}
const saved = name => JSON.parse(files.get("profile/" + name));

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

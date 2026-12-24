/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// How the address bar ranks open tabs, bookmarks and history (components/Store.sys.mjs).
// Run with: node coldfox/tests/run.mjs suggestions

import test from "node:test";
import assert from "node:assert/strict";

let files;
globalThis.ChromeUtils = {
  importESModule: () => ({ SafeFile, setTimeout, clearTimeout, AsyncShutdown: { profileBeforeChange: { addBlocker() {} } } }),
};
const { SafeFile } = await import("../components/SafeFile.sys.mjs");
globalThis.PathUtils = { profileDir: "profile", join: (...parts) => parts.join("/"), filename: path => path.split("/").pop() };
globalThis.Services = { wm: { getMostRecentWindow: () => null } };
globalThis.IOUtils = {
  exists: async path => files.has(path),
  read: async path => new TextEncoder().encode(files.get(path)),
  writeJSON: async (path, value) => files.set(path, JSON.stringify(value)),
  copy: async (from, to) => files.set(to, files.get(from)),
  getChildren: async () => [...files.keys()],
  remove: async path => files.delete(path),
};

const DAY = 86400000;
let copies = 0;
async function store({ bookmarks = [], history = [] } = {}) {
  files = new Map([["profile/bookmarks.json", JSON.stringify(bookmarks)], ["profile/history.json", JSON.stringify(history)]]);
  let { ColdFoxStore } = await import("../components/Store.sys.mjs?rank" + copies++);
  await ColdFoxStore.load();
  test.after(() => ColdFoxStore.flush());
  return ColdFoxStore;
}
const visit = (url, title, visits = 1, days = 0) => ({ url, title, visits, time: Date.now() - days * DAY });
const urls = rows => rows.map(r => r.url);

test("a site is found by the start of its address before a word of some title", async () => {
  let s = await store({ history: [
    visit("https://blog.example/post", "A git tutorial", 3),
    visit("https://www.github.com/", "Build software", 3),
    visit("https://x.example/digit", "Numbers", 3),
  ] });
  assert.deepEqual(urls(s.search("git")), ["https://www.github.com/", "https://blog.example/post", "https://x.example/digit"]);
  assert.equal(s.search("https://www.git")[0].url, "https://www.github.com/", "typed as a whole address");
});

test("often and lately visited pages come first", async () => {
  let s = await store({ history: [
    visit("https://news.example/once", "News once", 1, 0),
    visit("https://news.example/daily", "News daily", 40, 1),
    visit("https://news.example/old", "News old", 40, 300),
  ] });
  assert.deepEqual(urls(s.search("news")), ["https://news.example/daily", "https://news.example/old", "https://news.example/once"]);
});

test("every word must be there, in the title or the address, escapes read as letters", async () => {
  let s = await store({ history: [
    visit("https://pl.example/wiki/%C5%81%C3%B3d%C5%BA", "Miasto w Polsce"),
    visit("https://pl.example/wiki/Berlin", "Miasto w Niemczech"),
  ] });
  assert.deepEqual(urls(s.search("miasto łódź")), ["https://pl.example/wiki/%C5%81%C3%B3d%C5%BA"]);
  assert.equal(s.search("miasto").length, 2);
  assert.deepEqual(s.search("miasto paris"), []);
  assert.doesNotThrow(() => s.search("100% (a"));
  assert.deepEqual(s.search("  "), []);
});

test("one row for each address: an open tab, then a bookmark, then history", async () => {
  let s = await store({
    bookmarks: [{ title: "My mail", url: "https://mail.example/" }, { title: "My maps", url: "https://maps.example/" }],
    history: [visit("https://mail.example/", "Inbox (3)", 5), visit("https://maps.example/", "Maps"), visit("https://mango.example/", "Mango")],
  });
  let tab = { title: "Inbox (4)", url: "https://mail.example/", id: 7 };
  let rows = s.search("ma", 6, [tab]);
  assert.deepEqual(rows.map(r => [r.kind, r.title]), [["tab", "Inbox (4)"], ["bookmark", "My maps"], ["history", "Mango"]]);
  assert.equal(rows[0].tab, tab);
  assert.equal(s.search("my mail", 6, [tab])[0].kind, "tab", "found by the bookmark's name, still a tab");
});

test("an open tab not in history is suggested too", async () => {
  let s = await store();
  assert.deepEqual(s.search("priv", 6, [{ title: "Private notes", url: "https://n.example/" }]).map(r => r.kind), ["tab"]);
});

test("a reload is not another visit, coming back later is", async t => {
  let s = await store();
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000_000 });
  s.recordVisit("https://a.example/", "A");
  s.recordVisit("https://a.example/", "A");
  assert.equal(s.history[0].visits, 1);
  t.mock.timers.tick(60000);
  s.recordVisit("https://a.example/", "A");
  assert.equal(s.history[0].visits, 2);
});

test("tab search keeps the order it was given among equals", async () => {
  let s = await store();
  let list = [{ title: "Beta docs", url: "https://b.example/" }, { title: "Alpha docs", url: "https://a.example/" }, { title: "Other", url: "https://docs.example/" }];
  assert.deepEqual(s.matching("docs", list).map(x => x.title), ["Other", "Beta docs", "Alpha docs"]);
  assert.deepEqual(s.matching("", list), list);
});

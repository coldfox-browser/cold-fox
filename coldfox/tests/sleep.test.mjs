/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Which tabs may fall asleep, and what a woken one gets back.
// Run with: node coldfox/tests/run.mjs

import test from "node:test";
import assert from "node:assert/strict";
import { App, plain } from "./lib/browser.mjs";

const AFTER_3 = { "coldfox.sleep.minutes": 3 };
const AT_MOST_2 = { "coldfox.sleep.maxAwake": 2 };
const PAGES = ["a", "b", "c", "d", "e"].map(n => "https://" + n + ".example/");
const [A, B] = PAGES;
const MINUTE = 60000;
const asleep = win => Array.from(win.tabs).filter(t => t.sleeping).map(t => t.url);

// Two pages; A is in the background, B on screen.
async function two(prefs = AFTER_3) {
  let app = new App({ prefs });
  let win = await app.open({ urls: [A, B] });
  return { app, win, a: win.tabs[0], page: win.browsers[0] };
}

test("a tab nobody looked at for the chosen time falls asleep, the one on screen never", async () => {
  let { app, win, a } = await two();
  await app.tick(3 * MINUTE - 10000);
  assert.equal(a.sleeping, false);
  await app.tick(30000);
  assert.deepEqual(asleep(win), [A]);
  assert.equal(a.browser, null, "the page is gone");
  await app.tick(60 * MINUTE);
  assert.equal(win.selected.sleeping, false);
});

test("by default no tab falls asleep", async () => {
  let { app, win } = await two({});
  await app.tick(2 * 60 * MINUTE);
  assert.deepEqual(asleep(win), []);
});

test("the time counts from when a tab was left", async () => {
  let { app, win, a } = await two();
  await app.tick(2 * MINUTE);
  win.run("selectTab(tabs[0]); selectTab(tabs[1]);");
  await app.tick(2 * MINUTE);
  assert.equal(a.sleeping, false);
  await app.tick(2 * MINUTE);
  assert.equal(a.sleeping, true);
});

// Everything that keeps a tab awake: how it begins and how it ends.
const BUSY = [
  ["plays sound or video", p => (p.mediaController.isPlaying = true), p => (p.mediaController.isPlaying = false)],
  ["is muted", (p, t, w) => w.run("toggleMute(tabs[0])"), (p, t, w) => w.run("toggleMute(tabs[0])")],
  ["is still loading", p => (p.webProgress.isLoadingDocument = true), p => (p.webProgress.isLoadingDocument = false)],
  ["shows a dialog of its own", p => (p.dialog = true), p => (p.dialog = false)],
  ["uses the camera or microphone", p => (p.capturing = true), p => (p.capturing = false)],
  ["holds typed text", p => (p.page = { edited: true }), p => (p.page = { edited: false })],
  ["does not answer when asked about typed text", p => (p.page = null), p => (p.page = { edited: false })],
  ["asks for a permission", (p, t, w) => w.run("ColdFoxPermissionBar.queue.push({ browser: tabs[0].browser, page: tabs[0].browser.browsingContext.currentWindowGlobal, info: {}, resolve() {} })"), (p, t, w) => w.run("ColdFoxPermissionBar.queue.length = 0")],
  ["shows a certificate error", (p, t) => (t.tlsError = { url: t.url }), (p, t) => (t.tlsError = null)],
  ["is pinned", (p, t, w) => w.run("pinTab(tabs[0], true)"), (p, t, w) => w.run("pinTab(tabs[0], false)")],
];

test("a busy tab stays awake until it is done", async t => {
  for (let [what, begin, end] of BUSY) {
    await t.test(what, async () => {
      let { app, win, a, page } = await two({ ...AFTER_3, "coldfox.sleep.maxAwake": 1 });
      begin(page, a, win);
      await app.tick(30 * MINUTE);
      assert.equal(a.sleeping, false);
      end(page, a, win);
      await app.tick(4 * MINUTE);
      assert.equal(a.sleeping, true);
    });
  }
});

test("with a limit of awake tabs the ones left longest ago go first", async () => {
  let app = new App({ prefs: AT_MOST_2 });
  let win = await app.open({ urls: PAGES.slice(0, 4) });
  for (let i of [2, 0, 1, 3]) {
    await app.tick(1000);
    win.run(`selectTab(tabs[${i}])`);
  }
  await app.tick(10000);
  // D is on screen and B was left last: C and A, longest untouched, are asleep
  assert.deepEqual(asleep(win), [PAGES[0], PAGES[2]]);
});

test("pinned tabs take none of the awake places", async () => {
  let app = new App({ prefs: AT_MOST_2 });
  let win = await app.open({ urls: PAGES.slice(0, 4) });
  win.run("pinTab(tabs[0], true)");
  await app.tick(20000);
  assert.equal(win.tabs.filter(t => !t.sleeping).length, 3, "the pinned one and two more");
  assert.equal(win.tabs[0].sleeping, false);
});

test("only tabs with a page count against the limit of awake tabs", async () => {
  let app = new App({ prefs: AT_MOST_2 });
  let win = await app.open({ urls: [A, B] });
  // the start page and Settings have no page process
  win.run("newTab(undefined, false); openSettings(); selectTab(tabs[1]);");
  await app.tick(20000);
  assert.deepEqual(asleep(win), []);
});

test("restored tabs that were not opened yet count neither", async () => {
  let session = { windows: [[...PAGES.map(url => ({ url })), { url: "https://f.example/", active: true }]] };
  let app = new App({ prefs: { ...AT_MOST_2, "coldfox.startup": "restore" }, files: { "session.json": session } });
  let win = await app.open();
  win.run("selectTab(tabs[0])");
  await app.tick(20000);
  assert.deepEqual(asleep(win), []);
});

test("a woken tab gets its address, back and forward list, zoom and scroll position back", async () => {
  let { app, win, a, page } = await two();
  page.arrive(A + "second", "Second");
  page.history.entries.push(A + "second");
  win.run("selectTab(tabs[0]); zoomBy(1); zoomBy(1); zoomBy(1); zoomBy(1); selectTab(tabs[1])");
  page.page = { edited: false, scroll: { x: 0, y: 900 } };
  await app.tick(4 * MINUTE);
  assert.equal(a.sleeping, true);
  assert.equal(a.url, A + "second");
  assert.equal(a.title, "Second");

  win.run("selectTab(tabs[0])");
  let woken = a.browser;
  assert.notEqual(woken, page);
  assert.equal(woken.hidden, false);
  assert.equal(woken.fullZoom, 1.5);
  assert.deepEqual(plain(woken.history.entries), [A, A + "second"]);
  assert.equal(woken.currentURI.spec, A + "second");
  assert.deepEqual(plain(woken.messages), [["scroll", { x: 0, y: 900 }]]);
});

test("a tab put to sleep by hand keeps typed text awake and says why", async () => {
  let { app, win, a, page } = await two({});
  win.run("selectTab(tabs[0])");
  page.page = { edited: true };
  win.run("sleepByHand(selected, tabs[1])");
  await app.settle();
  assert.equal(a.sleeping, false);
  assert.equal(win.selected, a);
  assert.match(win.$("toast").textContent, /unsaved typing/);

  page.page = { edited: false };
  win.run("sleepByHand(selected, tabs[1])");
  await app.settle();
  assert.equal(a.sleeping, true);
  assert.equal(win.selected.url, B);
});

test("a tab used while it was asked about typed text stays awake", async () => {
  let { app, win, a, page } = await two();
  let answer;
  page.browsingContext.getAllBrowsingContextsInSubtree = () => [{
    currentWindowGlobal: { getActor: () => ({ sendQuery: () => new Promise(r => (answer = r)) }) },
  }];
  await app.tick(3 * MINUTE + 10000);
  assert.equal(typeof answer, "function", "the page was asked");
  win.run("selectTab(tabs[0]); selectTab(tabs[1]);");
  answer({ edited: false });
  await app.settle();
  assert.equal(a.sleeping, false);
});

test("closing the tab on screen wakes the neighbour it falls back to", async () => {
  let { app, win, a } = await two();
  await app.tick(4 * MINUTE);
  win.run("closeTab(selected)");
  assert.equal(win.selected, a);
  assert.equal(a.sleeping, false);
});

test("pinning a sleeping tab wakes it", async () => {
  let { app, win, a } = await two();
  await app.tick(4 * MINUTE);
  win.run("pinTab(tabs[0], true)");
  assert.equal(a.sleeping, false);
  assert.ok(a.browser);
});

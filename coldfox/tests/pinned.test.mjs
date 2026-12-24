/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Pinned tabs stay in front, never sleep and come back at every start.
// Run with: node coldfox/tests/run.mjs

import test from "node:test";
import assert from "node:assert/strict";
import { App } from "./lib/browser.mjs";

const RESTORE = { "coldfox.startup": "restore" };
const A = "https://a.example/", B = "https://b.example/", C = "https://c.example/";
const START = "chrome://coldfox-newtab/content/newtab.html";
const savedPins = app => app.saved("pinned.json").map(p => p.url);
const pins = win => Array.from(win.tabs).filter(t => t.pinned).map(t => t.url);
const order = win => Array.from(win.$("tabs").children).map(n => win.tabs.findIndex(t => t.node === n)).filter(i => i >= 0);

// A window with the three pages A, B and C, and no start page.
async function three(app) {
  let win = await app.open({ urls: [A, B, C] });
  assert.deepEqual(win.urls(), [A, B, C]);
  return win;
}

test("a pinned tab goes last among the pinned ones, an unpinned one right after them", async () => {
  let app = new App();
  let win = await three(app);
  win.run("pinTab(tabs[2], true)");
  assert.deepEqual(win.urls(), [C, A, B]);
  win.run("pinTab(tabs[2], true)"); // B
  assert.deepEqual(win.urls(), [C, B, A]);
  assert.deepEqual(order(win), [0, 1, 2], "the strip shows the same order");
  win.run("pinTab(tabs[0], false)");
  assert.deepEqual(win.urls(), [B, C, A]);
  assert.deepEqual(pins(win), [B]);
  assert.deepEqual(order(win), [0, 1, 2]);
});

test("pinned tabs come back at a start that restores nothing else", async () => {
  let app = new App();
  app.titles = { [A]: "Page A", [C]: "Page C" };
  let win = await three(app);
  win.run("pinTab(tabs[2], true); pinTab(tabs[1], true);"); // C, then A
  await app.quit();
  assert.deepEqual(app.saved("pinned.json"), [{ url: C, title: "Page C" }, { url: A, title: "Page A" }]);

  app = app.restart();
  win = await app.open();
  assert.deepEqual(win.urls(), [C, A, START]);
  assert.deepEqual(pins(win), [C, A]);
  assert.equal(win.selected.url, START);
});

test("a restored session does not bring a pinned tab back twice", async () => {
  let app = new App({ prefs: RESTORE });
  let win = await three(app);
  win.run("pinTab(tabs[1], true)");
  await app.quit();

  app = app.restart();
  win = await app.open();
  assert.deepEqual(win.urls(), [B, A, C]);
  assert.deepEqual(pins(win), [B]);
});

test("after a restart a pinned tab is pinned again in the window it was in", async () => {
  let app = new App({ prefs: RESTORE });
  let first = await app.open({ urls: [A] });
  let second = await app.open();
  second.run(`newTab("${B}"); pinTab(selected, true);`);
  first.run("pinTab(selected, true)");
  await app.quit();

  app = app.restart();
  await app.open();
  await app.tick(6000);
  assert.deepEqual(app.windows.map(pins), [[A], [B]]);
  assert.deepEqual(app.windows.map(w => w.urls().filter(u => u !== START)), [[A], [B]]);
  assert.deepEqual(savedPins(app).sort(), [A, B]);
});

test("two pinned tabs of the same page both come back", async () => {
  let app = new App();
  let win = await app.open({ urls: [A, A] });
  win.run("pinTab(tabs[0], true); pinTab(tabs[1], true);");
  await app.quit();
  app = app.restart();
  win = await app.open();
  assert.deepEqual(pins(win), [A, A]);
});

test("a pinned tab follows its address", async () => {
  let app = new App();
  let win = await app.open({ urls: [A] });
  win.run("pinTab(selected, true)");
  win.browsers[0].arrive(B, "Moved");
  await app.tick(6000);
  assert.deepEqual(app.saved("pinned.json"), [{ url: B, title: "Moved" }]);
});

test("closing many tabs keeps the pinned ones", async () => {
  for (let how of ["closeOthers(tabs[2])", "closeToTheRight(tabs[0])"]) {
    let win = await new App().open({ urls: [A, B, C] });
    win.run("pinTab(tabs[1], true)"); // B A C
    win.run(how);
    assert.ok(win.urls().includes(B), how);
    assert.equal(win.tabs.length, how.startsWith("closeOthers") ? 2 : 1, how);
  }
});

test("closing a pinned tab by hand takes it off the list", async () => {
  let app = new App();
  let win = await three(app);
  win.run("pinTab(tabs[0], true)");
  await app.tick(1);
  assert.deepEqual(savedPins(app), [A]);
  win.run("closeTab(tabs[0])");
  await app.tick(1);
  assert.deepEqual(savedPins(app), []);
});

test("a window closed while others stay open takes its pinned tabs with it", async () => {
  let app = new App();
  let first = await app.open({ urls: [A] });
  let second = await app.open({ urls: [B] });
  first.run("pinTab(selected, true)");
  second.run("pinTab(selected, true)");
  await app.tick(10);
  await second.close();
  await app.tick(6000);
  assert.deepEqual(savedPins(app), [A]);
});

test("closing the last window keeps its pinned tabs", async () => {
  let app = new App();
  let win = await app.open({ urls: [A] });
  win.run("pinTab(selected, true)");
  await win.close();
  assert.deepEqual(savedPins(app), [A]);
});

test("a window opened after all normal ones were closed has the pinned tabs again", async () => {
  let app = new App();
  let win = await app.open({ urls: [A] });
  win.run("pinTab(selected, true)");
  await app.open({ private: true }); // keeps the browser running
  await win.close();
  let again = await app.open();
  await app.tick(6000);
  assert.deepEqual(pins(again), [A]);
  assert.deepEqual(savedPins(app), [A]);
});

test("a private window neither gets pinned tabs nor saves its own", async () => {
  let app = new App({ files: { "pinned.json": [{ url: A }] } });
  let win = await app.open();
  let secret = await app.open({ private: true });
  assert.deepEqual(pins(secret), []);
  secret.run(`newTab("${B}"); pinTab(selected, true);`);
  await app.tick(12000);
  assert.deepEqual(pins(win), [A]);
  assert.deepEqual(savedPins(app), [A]);
});

test("a pinned page of a damaged list is skipped, the rest come back", async () => {
  let app = new App({ files: { "pinned.json": [null, { title: "no address" }, { url: 7 }, { url: A }] } });
  let win = await app.open();
  assert.deepEqual(pins(win), [A]);
});

/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Dragging tabs to reorder them, in the sidebar and in the strip on top.
// Run with: node coldfox/tests/run.mjs

import test from "node:test";
import assert from "node:assert/strict";
import { App } from "./lib/browser.mjs";

const PAGES = ["a", "b", "c", "d", "e"].map(n => "https://" + n + ".example/");
const names = win => win.urls().map(u => u.slice(8, 9)).join("");
const shown = win => Array.from(win.$("tabs").children, n => win.tabs.find(t => t.node === n)?.url.slice(8, 9) || "").join("");

// A window with the pages a to e; `pinned` of them, from the left, are pinned.
async function five({ layout = "left", pinned = 0 } = {}) {
  let win = await new App({ prefs: { "coldfox.layout": layout } }).open({ urls: PAGES });
  for (let i = 0; i < pinned; i++) {
    win.run(`pinTab(tabs[${i}], true)`);
  }
  assert.equal(names(win), "abcde");
  return win;
}

// Drags the tab at `from` to a point given relative to the tab at `to`, as parts of its size.
function dragTo(win, from, to, fx, fy, options) {
  let r = win.tabs[to].node.getBoundingClientRect();
  win.drag(win.tabs[from], r.left + r.width * fx, r.top + r.height * fy, options);
  assert.equal(shown(win), names(win), "the strip shows the order of the list");
}

test("in the sidebar the upper half of a tab means before it, the lower half after it", async () => {
  let win = await five();
  dragTo(win, 0, 2, 0.5, 0.25);
  assert.equal(names(win), "bacde");
  win = await five();
  dragTo(win, 0, 2, 0.5, 0.75);
  assert.equal(names(win), "bcade");
  win = await five();
  dragTo(win, 4, 1, 0.5, 0.25);
  assert.equal(names(win), "aebcd");
});

test("dragging past either end puts the tab first or last", async () => {
  let win = await five();
  win.drag(win.tabs[2], 10, -500);
  assert.equal(names(win), "cabde");
  win.drag(win.tabs[0], 10, 5000);
  assert.equal(names(win), "abdec");
});

test("in the strip on top the left and right halves decide", async () => {
  let win = await five({ layout: "top" });
  dragTo(win, 0, 3, 0.25, 0.5);
  assert.equal(names(win), "bcade");
  win = await five({ layout: "top" });
  dragTo(win, 4, 0, 0.75, 0.5);
  assert.equal(names(win), "aebcd");
});

test("pinned tabs change places among themselves, also from one row to the next", async () => {
  // four pinned tabs: three in the first row, one below
  let win = await five({ pinned: 4 });
  dragTo(win, 0, 2, 0.75, 0.5);
  assert.equal(names(win), "bcade");
  win = await five({ pinned: 4 });
  dragTo(win, 3, 1, 0.25, 0.5);
  assert.equal(names(win), "adbce");
  win = await five({ pinned: 4 });
  dragTo(win, 1, 3, 0.75, 0.5);
  assert.equal(names(win), "acdbe");
});

test("a pinned tab cannot be dragged out of the pinned ones, nor another one into them", async () => {
  for (let layout of ["left", "top"]) {
    let win = await five({ layout, pinned: 2 });
    win.drag(win.tabs[0], 5000, 5000);
    assert.equal(names(win), "bacde", layout);
    win.drag(win.tabs[4], -500, -500);
    assert.equal(names(win), "baecd", layout);
    assert.equal(Array.from(win.tabs).filter(t => t.pinned).length, 2, layout);
  }
});

test("the dragged tab is shown, and a sleeping one wakes", async () => {
  let win = await five();
  win.run("sleep(tabs[1])");
  dragTo(win, 1, 3, 0.5, 0.75);
  assert.equal(win.selected.url, PAGES[1]);
  assert.equal(win.selected.sleeping, false);
  assert.ok(!win.selected.node.classList.contains("dragging"), "let go");
});

test("a shaky click is not a drag", async () => {
  let win = await five();
  let tab = win.tabs[2];
  let r = tab.node.getBoundingClientRect();
  win.drag(tab, r.left + 6, r.top + 5);
  assert.equal(names(win), "abcde");
  assert.notEqual(win.selected, tab, "the click itself selects, not the drag");
});

test("a button released outside the window ends the drag", async () => {
  let win = await five();
  dragTo(win, 0, 1, 0.5, 0.75, { release: false });
  assert.equal(names(win), "bacde");
  win.events.emit("mousemove", { buttons: 0, clientX: 10, clientY: 5000 });
  win.events.emit("mousemove", { buttons: 1, clientX: 10, clientY: 5000 });
  assert.equal(names(win), "bacde");
});

test("a tab that closes while it is dragged is left alone", async () => {
  let win = await five();
  dragTo(win, 0, 1, 0.5, 0.75, { release: false });
  win.run("closeTab(selected)");
  win.events.emit("mousemove", { buttons: 1, clientX: 10, clientY: 5000 });
  assert.equal(names(win), "bcde");
});

test("the right button and the close button start no drag", async () => {
  let win = await five();
  let tab = win.tabs[0];
  for (let [target, button] of [[tab.node, 2], [tab.node.querySelector(".close"), 0]]) {
    win.$("tabs").emit("mousedown", { target, button, clientX: 2, clientY: 2 });
    win.events.emit("mousemove", { buttons: 1, clientX: 10, clientY: 5000 });
    assert.equal(names(win), "abcde");
  }
});

test("the new order of pinned tabs and of the session is what gets saved", async () => {
  let app = new App({ prefs: { "coldfox.startup": "restore" } });
  let win = await app.open({ urls: PAGES });
  win.run("pinTab(tabs[0], true); pinTab(tabs[1], true);");
  await app.tick(10);
  win.drag(win.tabs[1], 0, 5);
  win.drag(win.tabs[4], 10, 45);
  await app.quit();
  assert.deepEqual(app.saved("pinned.json").map(p => p.url), [PAGES[1], PAGES[0]]);
  app = app.restart();
  win = await app.open();
  assert.equal(names(win), "baecd");
});

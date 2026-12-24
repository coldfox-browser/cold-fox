/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// The side tab list: folding it to a rail and changing its width.
// Run with: node --test "coldfox/tests/*.test.mjs"

import test from "node:test";
import assert from "node:assert/strict";
import { App } from "./lib/browser.mjs";

const PAGES = ["a", "b", "c", "d", "e"].map(n => "https://" + n + ".example/");
const names = win => win.urls().map(u => u.slice(8, 9)).join("");
const root = win => win.document.documentElement;
const rail = win => root(win).hasAttribute("data-collapsed");
const width = win => root(win).style["--side-w"];
const letters = win => Array.from(win.tabs, t => t.node.dataset.letter || "-").join("");
const pref = (app, name) => app.prefs.get("coldfox.sidebar." + name);

async function five(prefs = {}) {
  let app = new App({ prefs });
  let win = await app.open({ urls: PAGES });
  return { app, win };
}

function key(win, name, mods = {}) {
  let prevented = false;
  win.$("side-resize").emit("keydown", { key: name, ...mods, preventDefault: () => (prevented = true) });
  return prevented;
}

// Presses on the edge of the list, moves the mouse along x and lets go.
function pull(win, from, to, { release = true } = {}) {
  win.$("side-resize").emit("mousedown", { button: 0, clientX: from });
  win.events.emit("mousemove", { buttons: 1, clientX: to });
  if (release) {
    win.events.emit("mouseup", { button: 0, clientX: to });
  }
}

test("nothing changes until it is used: full width, not folded", async () => {
  let { win } = await five();
  assert.equal(rail(win), false);
  assert.equal(width(win), "232px");
  assert.equal(letters(win), "-----");
  assert.equal(win.$("tabs").getAttribute("aria-orientation"), "vertical");
  assert.equal(win.$("collapse").getAttribute("aria-expanded"), "true");
});

test("folding gives every tab its letter and title, unfolding takes them back", async () => {
  let { app, win } = await five();
  win.run("pinTab(tabs[0], true)");
  win.$("collapse").click();
  await app.tick(10);
  assert.equal(rail(win), true);
  assert.equal(pref(app, "collapsed"), true);
  assert.equal(letters(win), "ABCDE");
  assert.equal(win.tabs[1].node.title, "https://b.example/");
  assert.equal(win.$("collapse").title, "Expand tab list");
  assert.equal(win.$("collapse").getAttribute("aria-expanded"), "false");
  win.$("collapse").click();
  await app.tick(10);
  assert.equal(rail(win), false);
  assert.equal(letters(win), "A----");
  assert.equal(win.tabs[1].node.title, "");
});

test("tabs opened into the folded list have their letter, in the background too", async () => {
  let { app, win } = await five({ "coldfox.sidebar.collapsed": true });
  assert.equal(letters(win), "ABCDE");
  win.run(`newTab("https://z.example/", false)`);
  assert.equal(win.tabs[5].node.dataset.letter, "Z");
  win.run("newTab()");
  await app.tick(10);
  assert.equal(win.tabs[6].node.dataset.letter, "N");
});

test("the choice is kept after a restart and reaches the other windows", async () => {
  let { app, win } = await five({ "coldfox.startup": "restore" });
  let other = await app.open({ urls: ["https://x.example/"] });
  win.$("collapse").click();
  await app.tick(10);
  assert.equal(rail(other), true);
  assert.equal(other.tabs[0].node.dataset.letter, "X");
  await app.quit();
  app = app.restart();
  win = await app.open();
  assert.equal(rail(win), true);
});

test("the strip on top is never folded, and the choice waits for the side list", async () => {
  let { app, win } = await five({ "coldfox.layout": "top", "coldfox.sidebar.collapsed": true });
  assert.equal(rail(win), false);
  assert.equal(letters(win), "-----");
  assert.equal(win.$("tabs").getAttribute("aria-orientation"), "horizontal");
  win.run(`setSetting("layout", "left")`);
  await app.tick(10);
  assert.equal(rail(win), true);
  assert.equal(letters(win), "ABCDE");
});

test("arrows, Home, End and Enter on the edge", async () => {
  let { app, win } = await five();
  assert.equal(key(win, "ArrowRight"), true);
  assert.equal(width(win), "248px");
  key(win, "ArrowLeft");
  key(win, "ArrowLeft");
  assert.equal(pref(app, "width"), 216);
  key(win, "End");
  assert.equal(width(win), "420px");
  key(win, "ArrowRight");
  assert.equal(width(win), "420px");
  key(win, "Home");
  assert.equal(width(win), "170px");
  key(win, "ArrowLeft");
  assert.equal(rail(win), true, "narrower than the narrowest folds it");
  key(win, "ArrowLeft");
  assert.equal(rail(win), true);
  key(win, "ArrowRight");
  assert.equal(rail(win), false);
  assert.equal(width(win), "170px");
  key(win, "Enter");
  assert.equal(rail(win), true);
  assert.equal(win.$("side-resize").getAttribute("aria-valuetext"), "Collapsed");
  key(win, " ");
  assert.equal(rail(win), false);
  assert.equal(key(win, "ArrowRight", { ctrlKey: true }), false, "shortcuts pass");
  assert.equal(key(win, "Tab"), false);
  assert.equal(width(win), "170px");
});

test("dragging the edge sizes the list and saves it when let go", async () => {
  let { app, win } = await five();
  pull(win, 232, 300, { release: false });
  assert.equal(width(win), "300px");
  assert.equal(root(win).hasAttribute("data-resizing"), true);
  assert.equal(pref(app, "width"), undefined);
  win.events.emit("mouseup", { button: 0 });
  assert.equal(pref(app, "width"), 300);
  assert.equal(root(win).hasAttribute("data-resizing"), false);
  pull(win, 300, 2000);
  assert.equal(width(win), "420px");
  pull(win, 420, 150);
  assert.equal(width(win), "170px");
  assert.equal(rail(win), false);
});

test("dragged far in it folds, keeps its width, and can be dragged out again", async () => {
  let { app, win } = await five({ "coldfox.sidebar.width": 300 });
  pull(win, 300, 60, { release: false });
  assert.equal(rail(win), true);
  assert.equal(letters(win), "ABCDE");
  win.events.emit("mouseup", { button: 0 });
  assert.equal(pref(app, "collapsed"), true);
  assert.equal(pref(app, "width"), 300);
  pull(win, 56, 250);
  assert.equal(rail(win), false);
  assert.equal(width(win), "250px");
  assert.equal(letters(win), "-----");
});

test("folding by dragging keeps the old width, whatever it passed on the way", async () => {
  let { app, win } = await five({ "coldfox.sidebar.width": 400 });
  win.$("side-resize").emit("mousedown", { button: 0, clientX: 400 });
  for (let x of [300, 200, 140, 20]) {
    win.events.emit("mousemove", { buttons: 1, clientX: x });
  }
  win.events.emit("mouseup", { button: 0 });
  assert.equal(rail(win), true);
  assert.equal(pref(app, "width"), 400);
});

test("a click on the edge changes nothing, a double click resets the width", async () => {
  let { app, win } = await five({ "coldfox.sidebar.width": 300 });
  win.$("side-resize").emit("mousedown", { button: 0, clientX: 300 });
  win.events.emit("mousemove", { buttons: 1, clientX: 300 });
  win.events.emit("mouseup", { button: 0 });
  assert.equal(width(win), "300px");
  win.$("side-resize").emit("dblclick", {});
  assert.equal(width(win), "232px");
  assert.equal(pref(app, "width"), 232);
});

test("a button released outside the window ends the drag of the edge", async () => {
  let { win } = await five();
  pull(win, 232, 280, { release: false });
  win.events.emit("mousemove", { buttons: 0, clientX: 400 });
  win.events.emit("mousemove", { buttons: 1, clientX: 400 });
  assert.equal(width(win), "280px");
});

test("a width nobody could drag to is brought back into range", async () => {
  let { win } = await five({ "coldfox.sidebar.width": 9000 });
  assert.equal(width(win), "420px");
  let again = await five({ "coldfox.sidebar.width": -5 });
  assert.equal(width(again.win), "170px");
});

test("in the folded list tabs are dragged up and down, pinned ones in front", async () => {
  let { win } = await five({ "coldfox.sidebar.collapsed": true });
  win.run("pinTab(tabs[0], true); pinTab(tabs[1], true); pinTab(tabs[2], true)");
  // lower half of the third: after it, however far to the left the pointer is
  win.drag(win.tabs[0], 1, 2 * 40 + 30);
  assert.equal(names(win), "bcade");
  win.drag(win.tabs[2], 39, 5);
  assert.equal(names(win), "abcde");
  win.drag(win.tabs[4], 5, 0);
  assert.equal(names(win), "abced", "not in among the pinned ones");
});

test("in the folded list pinning, muting, sleeping, the menu and the keys work as ever", async () => {
  let { app, win } = await five({ "coldfox.sidebar.collapsed": true });
  win.run("pinTab(tabs[1], true)");
  assert.equal(names(win), "bacde");
  assert.equal(win.tabs[0].node.hasAttribute("pinned"), true);
  win.run("toggleMute(tabs[1])");
  assert.equal(win.tabs[1].node.querySelector(".audio").dataset.state, "muted");
  win.run("sleep(tabs[2])");
  assert.equal(win.tabs[2].node.hasAttribute("sleeping"), true);
  assert.equal(win.tabs[2].node.dataset.letter, "C");
  win.$("tabs").emit("contextmenu", { target: win.tabs[3].node, clientX: 20, clientY: 130 });
  assert.equal(win.$("ctxmenu").hidden, false);
  win.run("closeMenu()");
  win.tabs[3].node.emit("keydown", { key: "Delete" });
  await app.tick(200);
  assert.equal(names(win), "bace");
});

/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Take screenshot: what is captured, what is written and when, and that nothing reaches
// the disk or the clipboard by itself. The clipboard is always a stand-in here.
// Run with: node --test coldfox/tests/

import fs from "node:fs";
import vm from "node:vm";
import test from "node:test";
import assert from "node:assert/strict";
import { App, plain } from "./lib/browser.mjs";

const SCRIPT = new vm.Script(fs.readFileSync(new URL("../content/screenshot.js", import.meta.url), "utf8"), { filename: "screenshot.js" });
const A = "https://a.example/";
const B = "https://b.example/";

// A window with screenshot.js, a page that can be drawn and stand-ins for canvas,
// Downloads and the clipboard.
async function opened({ urls = [A], size, private: isPrivate = false } = {}) {
  let app = new App();
  let win = await app.open({ urls, private: isPrivate });
  SCRIPT.runInContext(win.context);
  let drawn = [], copied = [], written = [], removed = [], rects = [];
  let shot = win.run("ColdFoxScreenshot");
  let g = win.context.window;
  g.devicePixelRatio = 1.5;
  g.DOMRect = class {
    constructor(x, y, width, height) {
      Object.assign(this, { x, y, width, height });
    }
  };
  g.IOUtils = { write: async (path, bytes) => written.push([path, [...bytes]]) };
  g.ColdFoxPageTools = {
    targetFile: async (ext, name) => ({ path: "Downloads/" + name + ext, remove: () => removed.push(name) }),
  };
  shot.canvas = (width, height) => {
    let c = win.document.createElement("canvas");
    Object.assign(c, { width, height });
    c.getContext = () => ({ drawImage: (...args) => drawn.push(args.slice(1)) });
    c.toBlob = done => done(new Blob([new Uint8Array([137, 80, 78, 71])]));
    return c;
  };
  shot.clipboardItem = bytes => ({ bytes: [...bytes] });
  shot.setClipboard = item => copied.push(item);
  for (let browser of win.browsers) {
    browser.browsingContext.currentWindowGlobal = {
      drawSnapshot: async (rect, scale) => {
        rects.push([rect && { ...rect }, scale]);
        let width = rect ? rect.width : 1000, height = rect ? rect.height : 600;
        return { width: width * scale, height: height * scale, close() {} };
      },
      getActor: () => ({ sendQuery: async () => size || { x: 0, y: 0, width: 1000, height: 2500 } }),
    };
  }
  let buttons = () => win.$("content").querySelectorAll("button").map(b => b.textContent);
  let press = label => win.$("content").querySelectorAll("button").find(b => b.textContent === label).click();
  let key = (k, mods = {}) => win.events.emit("keydown", { key: k, target: {}, ...mods });
  return { app, win, shot, drawn, copied, written, removed, rects, buttons, press, key };
}

test("a part dragged over is turned into pixels of the picture", async () => {
  let { win } = await opened();
  let region = (from, to) => {
    let r = win.run("shotRegion")(from, to, { left: 100, top: 50, width: 400, height: 300 }, 800, 600);
    return r && plain(r);
  };
  assert.deepEqual(region({ x: 110, y: 60 }, { x: 210, y: 160 }), { x: 20, y: 20, width: 200, height: 200 });
  // dragged up and to the left, past the edge
  assert.deepEqual(region({ x: 210, y: 160 }, { x: 0, y: 0 }), { x: 0, y: 0, width: 220, height: 220 });
  assert.equal(region({ x: 200, y: 200 }, { x: 202, y: 290 }), null);
});

test("a very long page is cut to what one picture can hold", async () => {
  let { win } = await opened();
  let fit = (w, h, s) => plain(win.run("shotFit")(w, h, s));
  assert.deepEqual(fit(1000, 5000, 1.5), { width: 1000, height: 5000, cut: false });
  let long = fit(1000, 1e7, 1);
  assert.deepEqual(long, { width: 1000, height: 32766, cut: true });
  let big = fit(1e7, 1e7, 2);
  assert.ok(big.cut && big.width * 2 <= 32766 && big.width * 2 * big.height * 2 <= 124925329);
});

test("Ctrl+Shift+S takes a picture and writes nothing until you choose", async () => {
  let { win, shot, written, copied, rects, buttons, press, key } = await opened();
  key("S", { ctrlKey: true, shiftKey: true });
  await win.app.tick(0);
  assert.deepEqual(rects, [[null, 1.5]]);
  assert.deepEqual(buttons(), ["Visible area", "Full page", "Cancel"]);
  press("Visible area");
  assert.deepEqual(buttons(), ["Save as PNG", "Copy", "Back", "Cancel"]);
  assert.deepEqual([written, copied], [[], []]);
  press("Cancel");
  assert.equal(shot.panel, null);
  assert.equal(win.$("content").querySelectorAll("#shot").length, 0); // querySelector would make one
  assert.deepEqual([written, copied], [[], []]);
});

test("Save as PNG writes one file, Copy only fills the clipboard", async () => {
  let { win, shot, written, copied, press } = await opened();
  await shot.start();
  press("Visible area");
  press("Save as PNG");
  await win.app.tick(0);
  assert.equal(written.length, 1);
  assert.match(written[0][0], /^Downloads\/Screenshot \d{4}-\d\d-\d\d \d{6}\.png$/);
  assert.deepEqual(copied, []);
  assert.equal(shot.panel, null);

  await shot.start();
  press("Visible area");
  press("Copy");
  await win.app.tick(0);
  assert.equal(written.length, 1);
  assert.deepEqual(copied, [{ bytes: [137, 80, 78, 71] }]);
  assert.equal(shot.panel, null);
});

test("a failed write leaves no empty file behind and keeps the picture", async () => {
  let { win, shot, removed, press } = await opened();
  win.context.window.IOUtils = { write: async () => { throw new Error("disk full"); } };
  await shot.start();
  press("Visible area");
  press("Save as PNG");
  await win.app.tick(0);
  assert.equal(removed.length, 1);
  assert.ok(shot.panel && shot.picture);
});

test("the full page is drawn in pieces at the scale of the screen", async () => {
  let { win, shot, rects, drawn, press } = await opened();
  await shot.start();
  press("Full page");
  await win.app.tick(0);
  assert.deepEqual(rects.slice(1).map(([r]) => [r.x, r.y, r.width, r.height]), [[0, 0, 1000, 1026], [0, 1024, 1000, 1026], [0, 2048, 1000, 452]]);
  assert.deepEqual(drawn.slice(1), [[0, 0], [0, 1536], [0, 3072]]);
  assert.deepEqual([shot.picture.width, shot.picture.height], [1500, 3750]);
});

test("a page size that is not made of numbers is refused", async () => {
  let { win, shot, buttons, press } = await opened({ size: { x: 0, y: 0, width: "1000", height: 1e400 } });
  await shot.start();
  press("Full page");
  await win.app.tick(0);
  assert.equal(shot.picture, null);
  assert.deepEqual(buttons(), ["Visible area", "Full page", "Cancel"]);
});

test("another tab, the settings, Esc and a second Ctrl+Shift+S put it away", async () => {
  let { win, shot, key } = await opened({ urls: [A, B] });
  for (let leave of [() => win.run("selectTab(tabs[0])"), () => win.run("openSettings()"), () => key("Escape"), () => key("S", { ctrlKey: true, shiftKey: true })]) {
    win.run("selectTab(tabs[1])");
    await shot.start();
    assert.ok(shot.panel);
    leave();
    await win.app.tick(0);
    assert.equal(shot.panel, null);
  }
});

test("the right-click menu of a page offers it, and the home page has nothing to take", async () => {
  let { win, shot } = await opened();
  win.run("pageMenu(selected.browser, { screenX: 0, screenY: 0 })");
  let item = win.$("ctxmenu").querySelectorAll("button").find(b => b.textContent.startsWith("Take screenshot"));
  assert.match(item.textContent, /Ctrl\+Shift\+S/);
  win.run("newTab()");
  await shot.start();
  assert.equal(shot.panel, null);
  assert.equal(win.$("toast").textContent, "Open a web page to take a screenshot of it");
});

test("not on top of a print preview", async () => {
  let { win, shot } = await opened();
  win.context.window.ColdFoxPrint = { has: () => true };
  await shot.start();
  assert.equal(shot.panel, null);
  assert.equal(win.$("toast").textContent, "Close the print preview first");
});

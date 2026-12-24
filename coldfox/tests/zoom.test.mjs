/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Page zoom: remembered per site, shown in the address bar, never saved from a private
// window. Run with: node --test coldfox/tests/

import test from "node:test";
import assert from "node:assert/strict";
import { App, plain } from "./lib/browser.mjs";

const A = "https://a.example/";
const B = "https://b.example/";
const percent = browser => Math.round(browser.fullZoom * 100);
const shown = win => (win.$("zoom").hidden ? null : win.$("zoom").textContent);
const go = (win, url) => win.selected.browser.arrive(url);

async function opened(options = {}, urls = [A]) {
  let app = new App(options);
  let win = await app.open({ urls });
  return { app, win, page: win.selected.browser };
}

test("each site keeps its own zoom, also after a restart", async () => {
  let { app, win, page } = await opened();
  win.run("zoomBy(1); zoomBy(1)");
  assert.equal(percent(page), 120);
  go(win, B);
  assert.equal(percent(page), 100);
  win.run("zoomBy(-1)");
  go(win, A + "other/page?x=1#y");
  assert.equal(percent(page), 120);
  await app.tick(0);
  assert.deepEqual(app.saved("zoom.json"), { "a.example": 120, "b.example": 90 });

  let next = app.restart();
  // the module remembers nothing: the file is read again
  let later = await next.open({ urls: [B] });
  assert.equal(percent(later.selected.browser), 90);
});

test("the address bar shows a zoom that is not the default and a click resets it", async () => {
  let { app, win, page } = await opened();
  assert.equal(shown(win), null);
  win.run("zoomBy(1)");
  assert.equal(shown(win), "110%");
  assert.match(win.$("zoom").title, /Zoom 110%. Reset to 100% \(Ctrl\+0\)/);
  win.$("zoom").emit("click", {});
  await app.tick(0);
  assert.equal(percent(page), 100);
  assert.equal(shown(win), null);
  assert.deepEqual(app.saved("zoom.json"), {});
});

test("switching tabs shows the zoom of the tab on screen", async () => {
  let { win } = await opened({}, [A, B]);
  win.run("zoomBy(1)"); // b is on screen
  win.run("selectTab(tabs[0])");
  assert.equal(shown(win), null);
  win.run("selectTab(tabs[1])");
  assert.equal(shown(win), "110%");
  win.run("openSettings()");
  assert.equal(shown(win), null);
});

test("Ctrl with +, - and 0 zoom", async () => {
  let { win, page } = await opened();
  let press = key => win.events.emit("keydown", { key, ctrlKey: true, target: {}, preventDefault() {}, stopPropagation() {} });
  press("+");
  press("=");
  assert.equal(percent(page), 120);
  press("-");
  assert.equal(percent(page), 110);
  press("0");
  assert.equal(percent(page), 100);
});

test("Ctrl with the wheel zooms when the engine asks for a step", async () => {
  let { win, page } = await opened();
  win.$("content").emit("DoZoomEnlarge", { target: page });
  assert.equal(percent(page), 110);
  win.$("content").emit("DoZoomReduce", { target: page });
  win.$("content").emit("DoZoomReduce", { target: page });
  assert.equal(percent(page), 90);
});

test("zoom stops at the ends of the scale", async () => {
  let { win, page } = await opened();
  win.run("for (let i = 0; i < 30; i++) zoomBy(1)");
  assert.equal(percent(page), 500);
  win.run("for (let i = 0; i < 30; i++) zoomBy(-1)");
  assert.equal(percent(page), 30);
});

test("the default from Settings applies to sites without a zoom of their own", async () => {
  let { app, win, page } = await opened();
  win.run("setSetting('zoom', 130)");
  await app.tick(0);
  assert.equal(percent(page), 130);
  assert.equal(shown(win), null);
  win.run("zoomBy(-1)");
  assert.equal(shown(win), "120%");
  go(win, B);
  assert.equal(percent(page), 130);
  go(win, A);
  assert.equal(percent(page), 120);
  win.run("zoomBy(0)");
  await app.tick(0);
  assert.equal(percent(page), 130);
  assert.deepEqual(app.saved("zoom.json"), {});
});

test("other tabs and windows on the same site follow", async () => {
  let { app, win } = await opened({}, [A]);
  let other = await app.open({ urls: [A] });
  win.run("zoomBy(1)");
  assert.equal(percent(other.selected.browser), 110);
  assert.equal(shown(other), "110%");
  await other.close();
  win.run("zoomBy(1)"); // the closed window is not called
  assert.deepEqual(plain(app.errors), []);
});

test("a private window saves no zoom", async () => {
  let { app, win } = await opened();
  win.run("zoomBy(1)");
  await app.tick(0);
  let secret = await app.open({ private: true, urls: [A] });
  let page = secret.selected.browser;
  assert.equal(percent(page), 110, "it follows what was saved");
  secret.run("zoomBy(1)");
  go(secret, "https://secret.example/");
  secret.run("zoomBy(1)");
  go(secret, A);
  assert.equal(percent(page), 120, "and keeps its own choice while it is open");
  secret.run("zoomBy(0)");
  go(secret, "https://secret.example/");
  assert.equal(percent(page), 110);
  go(secret, A);
  assert.equal(percent(page), 100);
  await app.tick(0);
  assert.equal(percent(win.selected.browser), 110);
  assert.deepEqual(app.saved("zoom.json"), { "a.example": 110 });
});

test("a file on disk keeps its zoom only while you stay on it", async () => {
  let { app, win, page } = await opened({}, ["file:///C:/notes.html"]);
  win.run("zoomBy(1)");
  go(win, "file:///C:/notes.html#two");
  assert.equal(percent(page), 110);
  go(win, "file:///C:/other.html");
  assert.equal(percent(page), 100);
  await app.tick(0);
  assert.equal(app.saved("zoom.json"), null);
});

test("clearing browsing data forgets the zoomed sites and copies of the list", async () => {
  let { app, win, page } = await opened({ files: { "zoom.json": "{ broken" } });
  // the parts of "Clear browsing data" that need the engine
  win.run(`Services.prompt.confirm = () => true;
    Services.clearData = { deleteData() {} };
    let load = ChromeUtils.importESModule;
    ChromeUtils.importESModule = url => url.includes("FormHistory") ? { FormHistory: { update: async () => {} } }
      : url.includes("IconParent") ? { IconStore: { clear: async () => {} } } : load(url);`);
  win.run("zoomBy(1)");
  await app.tick(0);
  assert.ok(app.names().some(n => n.startsWith("zoom.json.broken-")));
  win.run("clearBrowsingData()");
  await app.tick(0);
  assert.deepEqual(app.saved("zoom.json"), {});
  assert.deepEqual(app.names().filter(n => n.startsWith("zoom.json.")), []);
  assert.equal(percent(page), 100);
});

test("nonsense in zoom.json is left out", async () => {
  let { page, win } = await opened({ files: { "zoom.json": { "a.example": "huge", "b.example": 150 } } });
  assert.equal(percent(page), 100);
  go(win, B);
  assert.equal(percent(page), 150);
});

/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// "Open my tabs from last time": what session.json holds and what comes back.
// Run with: node coldfox/tests/run.mjs

import test from "node:test";
import assert from "node:assert/strict";
import { App, plain } from "./lib/browser.mjs";

const RESTORE = { "coldfox.startup": "restore" };
const A = "https://a.example/", B = "https://b.example/", C = "https://c.example/";
const START = "chrome://coldfox-newtab/content/newtab.html";
const windowUrls = app => app.saved("session.json").windows.map(w => w.map(t => t.url));

test("tabs are saved with their title and the one that was on screen", async () => {
  let app = new App({ prefs: RESTORE });
  app.titles = { [A]: "Page A", [B]: "Page B" };
  let win = await app.open();
  win.run(`newTab("${A}"); newTab("${B}"); selectTab(tabs[1]);`);
  await app.tick(5000);
  assert.deepEqual(app.saved("session.json"), {
    windows: [[{ url: A, title: "Page A", active: true }, { url: B, title: "Page B", active: false }]],
  });
});

test("after a restart the tabs are back, and only the one shown is loaded", async () => {
  let app = new App({ prefs: RESTORE });
  app.titles = { [A]: "Page A", [B]: "Page B" };
  let win = await app.open();
  win.run(`newTab("${A}"); newTab("${B}"); selectTab(tabs[1]);`);
  await app.quit();

  app = app.restart();
  win = await app.open();
  assert.deepEqual(win.urls(), [A, B]);
  assert.equal(win.selected.url, A);
  assert.deepEqual(win.browsers.map(b => b.loads), [[A]]);
  assert.equal(win.tabs[1].title, "Page B", "an unloaded tab keeps its title");

  win.run("selectTab(tabs[1])");
  assert.deepEqual(win.browsers[1].loads, [B]);
});

test("every window comes back as a window of its own", async () => {
  let app = new App({ prefs: RESTORE });
  let first = await app.open();
  first.run(`newTab("${A}")`);
  let second = await app.open();
  second.run(`newTab("${B}"); newTab("${C}");`);
  await app.quit();
  assert.deepEqual(windowUrls(app), [[A], [B, C]]);

  app = app.restart();
  await app.open();
  assert.deepEqual(app.windows.map(w => w.urls()), [[A], [B, C]]);
});

test("a window closed while others stay open is gone; the last one is kept", async () => {
  let app = new App({ prefs: RESTORE });
  let first = await app.open();
  first.run(`newTab("${A}")`);
  let second = await app.open();
  second.run(`newTab("${B}")`);
  await second.close();
  assert.deepEqual(windowUrls(app), [[A]]);
  await first.close();
  assert.deepEqual(windowUrls(app), [[A]]);
});

test("sleeping tabs and pages still on their way keep their address", async () => {
  let app = new App({ prefs: RESTORE });
  let win = await app.open();
  win.run(`newTab("${A}"); newTab("${B}");`);
  win.run("sleep(tabs[1])");
  assert.equal(win.tabs[1].sleeping, true);
  app.arrive = false;
  win.run(`newTab("${C}")`);
  await app.tick(5000);
  assert.deepEqual(windowUrls(app), [[A, B, C]]);
});

test("the start page is not saved, Settings comes back as Settings", async () => {
  let app = new App({ prefs: RESTORE });
  let win = await app.open();
  win.run(`openSettings(); newTab("${A}"); newTab();`);
  await app.quit();
  assert.deepEqual(windowUrls(app), [["coldfox://settings", A]]);

  app = app.restart();
  win = await app.open();
  assert.deepEqual(win.urls(), ["coldfox://settings", A]);
  assert.equal(win.tabs[0].prefs, true);
  assert.equal(win.browsers.length, 1, "Settings has no page process");
});

test("an untouched second window does not replace the saved tabs", async () => {
  let app = new App({ prefs: RESTORE, files: { "session.json": { windows: [[{ url: A }]] } } });
  let win = await app.open();
  assert.deepEqual(win.urls(), [A]);
  let second = await app.open();
  assert.deepEqual(second.urls(), [START]);
  await app.tick(10000);
  assert.deepEqual(windowUrls(app), [[A]]);
});

test("the plain list of addresses older versions saved is still read", async () => {
  let app = new App({ prefs: RESTORE, files: { "session.json": [A, B] } });
  let win = await app.open();
  assert.deepEqual(win.urls(), [A, B]);
  assert.equal(win.selected.url, B);
});

test("a link that started the browser comes after the saved tabs", async () => {
  let app = new App({ prefs: RESTORE, files: { "session.json": { windows: [[{ url: A, active: true }]] } } });
  let win = await app.open({ urls: [B] });
  assert.deepEqual(win.urls(), [A, B]);
  assert.equal(win.selected.url, B);
});

test("with another startup setting nothing is restored", async () => {
  let app = new App({ files: { "session.json": { windows: [[{ url: A }]] } } });
  let win = await app.open();
  assert.deepEqual(win.urls(), [START]);
});

test("a damaged session file gives the start page", async () => {
  for (let damaged of ["", "{", "null", '{"windows":5}']) {
    let app = new App({ prefs: RESTORE, files: { "session.json": damaged } });
    let win = await app.open();
    assert.deepEqual(win.urls(), [START], JSON.stringify(damaged));
  }
});

test("a private window saves nothing of its own", async () => {
  let app = new App({ prefs: RESTORE });
  let win = await app.open();
  win.run(`newTab("${A}")`);
  let secret = await app.open({ private: true });
  secret.run(`newTab("${B}")`);
  await app.tick(10000);
  await app.quit();
  assert.deepEqual(windowUrls(app), [[A]]);
  assert.ok(![...app.files.values()].some(text => text.includes("b.example")));
});

test("closing the last normal window while a private one stays keeps its tabs", async () => {
  let app = new App({ prefs: RESTORE });
  let win = await app.open();
  win.run(`newTab("${A}")`);
  let secret = await app.open({ private: true });
  await win.close();
  await app.tick(10000);
  assert.deepEqual(windowUrls(app), [[A]]);
  let again = await app.open();
  assert.deepEqual(again.urls(), [A]);
  assert.equal(secret.tabs.length, 1);
});

test("a tab closed before its page arrived can be opened again", async () => {
  let app = new App();
  let win = await app.open();
  app.arrive = false;
  win.run(`newTab("${A}")`);
  win.run("closeTab(selected)");
  win.run("reopenClosedTab()");
  assert.equal(win.selected.url, A);
});

test("duplicating a tab whose page has not arrived opens the same address", async () => {
  let app = new App();
  let win = await app.open();
  app.arrive = false;
  win.run(`newTab("${A}")`);
  win.run("duplicateTab(selected)");
  assert.deepEqual(plain(win.urls().slice(1)), [A, A]);
});

test("closed tabs come back last first, without the start page and Settings", async () => {
  let app = new App();
  let win = await app.open();
  win.run(`newTab("${A}"); newTab("${B}"); openSettings();`);
  win.run("[...tabs].forEach(t => closeTab(t))");
  assert.deepEqual(win.urls(), [START], "closing the last tab leaves a start page");
  win.run("reopenClosedTab()");
  assert.equal(win.selected.url, B);
  win.run("reopenClosedTab()");
  assert.equal(win.selected.url, A);
  win.run("reopenClosedTab()");
  assert.equal(win.tabs.length, 3);
});

test("a page that asks to stay is only closed when the person says so", async () => {
  let app = new App();
  let win = await app.open();
  win.run(`newTab("${A}")`);
  let page = win.browsers[0];
  page.hasBeforeUnload = true;
  page.permitUnload = false;
  win.confirmAnswer = 1; // Stay
  win.run("closeTab(selected)");
  await app.settle();
  assert.deepEqual(win.prompts, ["Leave this page?"]);
  assert.equal(win.tabs.length, 2);
  win.confirmAnswer = 0; // Leave page
  win.run("closeTab(selected)");
  await app.settle();
  assert.equal(win.tabs.length, 1);
});

test("a page without a title does not keep the title of the page before it", async () => {
  let app = new App();
  app.titles = { [A]: "Page A" };
  let win = await app.open();
  win.run(`newTab("${A}")`);
  await app.tick(1000);
  assert.equal(win.selected.title, "Page A");
  win.run(`load(selected, "${B}plain")`);
  await app.tick(1000);
  assert.equal(win.selected.title, B + "plain");
});

test("a page on its way to another process has no history, and that is not an error", async () => {
  let app = new App();
  let win = await app.open();
  win.run(`newTab("${A}")`);
  let browser = win.selected.browser;
  browser.webNavigation = null;
  Object.defineProperty(browser, "canGoBack", { get: () => { throw new TypeError("no webNavigation"); } });
  win.run("refresh()");
  assert.equal(win.run('$("back").disabled'), true);
});

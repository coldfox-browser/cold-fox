/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// "Switch to tab" in the address bar and tab search (Ctrl+Shift+A), across windows.
// Run with: node coldfox/tests/run.mjs tab-search

import test from "node:test";
import assert from "node:assert/strict";
import { App, plain } from "./lib/browser.mjs";

const A = "https://a.example/";
const B = "https://b.example/";
const C = "https://c.example/";
const SECRET = "https://secret.example/";

// Suggests the open tabs that have the words; how the real store ranks: suggestions.test.mjs.
const openOnly = (query, limit, open) => open.filter(t => (t.title + " " + t.url).includes(query))
  .map(t => ({ kind: "tab", title: t.title, url: t.url, tab: t }));

function app() {
  let app = new App();
  app.search = openOnly;
  app.titles = { [A]: "Apples", [B]: "Bananas", [C]: "Cherries", [SECRET]: "Secret" };
  return app;
}

const key = (win, key, more = {}) => win.events.emit("keydown", { key, target: win.document, ...more });
const tabSearch = win => key(win, "A", { ctrlKey: true, shiftKey: true });
const type = (win, id, text) => {
  win.$(id).value = text;
  win.$(id).emit("input");
};
const press = (win, id, key, more = {}) => Promise.all(win.$(id).emit("keydown", { key, ...more }));
// What the panel lists, as "title note" lines under their headings.
const listed = win => win.$("ts-list").children.map(n => n.classList.contains("row")
  ? [n.children[1].textContent, n.children[3].textContent].filter(Boolean).join(" | ")
  : "# " + n.textContent);
const marked = win => win.$("ts-list").children.filter(n => n.hasAttribute("selected")).map(n => n.children[1].textContent);

test("the address bar offers a tab of another window, and Enter switches to it", async () => {
  let browser = app();
  let one = await browser.open({ urls: [A] });
  let two = await browser.open({ urls: [B] });
  type(one, "urlbar", "b.example");
  let rows = one.$("suggest").children;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].children.at(-1).textContent, "Switch to tab");
  await press(one, "urlbar", "ArrowDown");
  assert.equal(one.$("urlbar").value, B);
  await press(one, "urlbar", "Enter");
  assert.equal(browser.focused, two);
  assert.deepEqual(one.urls(), [A], "nothing was loaded here");
  assert.equal(one.$("urlbar").value, A, "the typed text is gone");
  assert.equal(one.$("suggest").hidden, true);
});

test("the tab on screen is not offered, and a start page left behind is closed", async () => {
  let browser = app();
  let win = await browser.open({ urls: [A] });
  type(win, "urlbar", "a.example");
  assert.equal(win.$("suggest").hidden, true);
  win.run("newTab()");
  type(win, "urlbar", "a.example");
  win.$("suggest").children[0].emit("mousedown");
  assert.deepEqual(win.urls(), [A]);
  assert.equal(win.selected.url, A);
});

test("Alt+Enter opens the address in a new tab, and a tab closed meanwhile is loaded", async () => {
  let browser = app();
  let one = await browser.open({ urls: [A] });
  let two = await browser.open({ urls: [B] });
  type(one, "urlbar", "b.example");
  await press(one, "urlbar", "ArrowDown");
  await press(one, "urlbar", "Enter", { altKey: true });
  assert.deepEqual(one.urls(), [A, B]);
  one.run("closeTab(selected)");
  type(one, "urlbar", "b.example");
  two.run("newTab(); closeTab(tabs[0])");
  one.$("suggest").children[0].emit("mousedown");
  assert.equal(one.selected.url, B);
});

test("private and normal windows never see each other's tabs", async () => {
  let browser = app();
  let normal = await browser.open({ urls: [A] });
  let secret = await browser.open({ urls: [SECRET], private: true });
  secret.run(`newTab("${C}"); closeTab(selected)`);
  type(normal, "urlbar", "example");
  assert.equal(normal.$("suggest").hidden, true);
  tabSearch(normal);
  assert.deepEqual(listed(normal), ["# Open tabs", "Apples | Current tab"]);
  tabSearch(secret);
  assert.deepEqual(listed(secret), ["# Open tabs", "Secret | Current tab", "# Recently closed", "Cherries"]);
  await secret.close();
  tabSearch(normal);
  tabSearch(normal);
  assert.deepEqual(listed(normal), ["# Open tabs", "Apples | Current tab"], "nothing of it after it closed");
});

test("Ctrl+Shift+A lists the tabs, the last used first, and Enter goes back to it", async () => {
  let browser = app();
  let one = await browser.open({ urls: [A] });
  await browser.tick(1000);
  one.run(`newTab("${B}")`);
  await browser.tick(1000);
  let two = await browser.open({ urls: [C] });
  await browser.tick(1000);
  tabSearch(one);
  assert.equal(one.$("tabsearch").hidden, false);
  assert.deepEqual(listed(one), ["# Open tabs", "Cherries | Other window", "Apples", "Bananas | Current tab"]);
  assert.deepEqual(marked(one), ["Cherries"]);
  await press(one, "ts-input", "ArrowDown");
  assert.deepEqual(marked(one), ["Apples"]);
  await press(one, "ts-input", "ArrowUp");
  await press(one, "ts-input", "Enter");
  assert.equal(one.$("tabsearch").hidden, true);
  assert.equal(browser.focused, two);

  tabSearch(one);
  type(one, "ts-input", "appl");
  assert.deepEqual(listed(one), ["# Open tabs", "Apples"]);
  await press(one, "ts-input", "Enter");
  assert.equal(one.selected.url, A);
  tabSearch(one);
  type(one, "ts-input", "zzz");
  assert.deepEqual(listed(one), ["No tabs match."].map(t => "# " + t));
  await press(one, "ts-input", "Enter");
  key(one, "Escape");
  assert.equal(one.$("tabsearch").hidden, true);
});

test("a recently closed tab is opened again once, from any window", async () => {
  let browser = app();
  let one = await browser.open({ urls: [A] });
  let two = await browser.open({ urls: [B] });
  one.run(`newTab("${C}"); closeTab(selected)`);
  tabSearch(two);
  type(two, "ts-input", "cherr");
  assert.deepEqual(listed(two), ["# Recently closed", "Cherries"]);
  await press(two, "ts-input", "Enter");
  assert.deepEqual(two.urls(), [B, C]);
  one.run("reopenClosedTab()");
  assert.deepEqual(one.urls(), [A], "it is open again, not closed any more");
});

test("the tabs of a closed window can be found, until history is cleared", async () => {
  let browser = app();
  let one = await browser.open({ urls: [A] });
  let two = await browser.open({ urls: [B] });
  one.run(`newTab("${C}"); closeTab(selected)`);
  await browser.tick(1000);
  await two.close();
  tabSearch(one);
  assert.deepEqual(listed(one), ["# Open tabs", "Apples | Current tab", "# Recently closed", "Bananas", "Cherries"]);
  one.run("ExtBridge.forgetClosed(); reopenClosedTab()");
  assert.deepEqual(one.urls(), [A]);
  tabSearch(one);
  tabSearch(one);
  assert.deepEqual(listed(one), ["# Open tabs", "Apples | Current tab"]);
});

test("switching tabs closes the list", async () => {
  let browser = app();
  let win = await browser.open({ urls: [A] });
  win.run(`newTab("${B}")`);
  tabSearch(win);
  key(win, "Tab", { ctrlKey: true });
  assert.equal(win.$("tabsearch").hidden, true);
  assert.deepEqual(plain(win.urls()), [A, B]);
});

test("a recently closed tab is listed without the name part of its address", async () => {
  let browser = app();
  let win = await browser.open({ urls: [A] });
  win.run('newTab("https://bank.example@evil.example/"); closeTab(selected)');
  tabSearch(win);
  let row = win.$("ts-list").children.filter(n => n.classList.contains("row")).at(-1);
  assert.equal(row.children[2].textContent, "https://evil.example/");
  assert.doesNotMatch(row.getAttribute("aria-label"), /bank/);
});

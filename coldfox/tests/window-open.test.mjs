/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// window.open and target=_blank from pages in the browser's own process (an extension's
// popup, sidebar or tab). Run with: node --test coldfox/tests/
// The engine's side is a stand-in: it asks for a tab and loads the page in it itself.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { App } from "./lib/browser.mjs";

const HELP = "https://example.com/help";
const NEWTAB = 3;

async function open(isRemote) {
  let win = await new App().open({ urls: ["https://one.example/"] });
  let before = win.tabs.length;
  let openWindowInfo = { isRemote };
  let context = win.run("window").browserDOMWindow.createContentWindow({ spec: HELP }, openWindowInfo, NEWTAB, 0, {});
  return { win, before, context, openWindowInfo };
}

test("a page in this process gets a tab for the window it opens", async () => {
  let { win, before, context, openWindowInfo } = await open(false);
  assert.equal(win.tabs.length, before + 1);
  let tab = win.tabs.at(-1);
  assert.equal(context, tab.browser.browsingContext);
  assert.equal(tab.browser.openWindowInfo, openWindowInfo);
  assert.equal(tab.browser.getAttribute("remote"), null);
  assert.equal(tab.browser.getAttribute("maychangeremoteness"), "true"); // the web goes to a content process
  assert.deepEqual([...tab.browser.loads], []); // the engine loads it
});

test("a web page's window keeps its content process", async () => {
  let { win } = await open(true);
  assert.equal(win.tabs.at(-1).browser.getAttribute("remote"), "true");
});

// The address is the page's choice, so it must never be loaded with the browser's rights.
test("openURI loads with the principal of the page that asked", async () => {
  let win = await new App().open({ urls: ["https://one.example/"] });
  let asked = { name: "the page" };
  let loaded;
  let context = win.run("window").browserDOMWindow;
  win.run("window").document.createXULElement = (create => () => Object.assign(create(), { loadURI: (uri, how) => (loaded = how) }))(win.document.createXULElement);
  context.openURI({ spec: HELP }, { isRemote: true }, NEWTAB, 0, asked);
  assert.equal(loaded.triggeringPrincipal, asked);
});

// What happens when a page calls window.close(). target says what the event names.
function closing(target) {
  let remote = { contentWindow: null };
  let local = { contentWindow: { name: "extension page" } };
  let tabs = [{ browser: remote }, { browser: local }, { browser: null }];
  let closed = [];
  let listener, ready;
  let context = vm.createContext({
    tabs,
    closeTab: tab => closed.push(tabs.indexOf(tab)),
    window: { addEventListener: (type, fn) => (ready = fn) },
    $: () => ({ addEventListener: (type, fn) => (listener = fn) }),
  });
  vm.runInContext(fs.readFileSync(new URL("../content/pagetools.js", import.meta.url), "utf8"), context);
  ready();
  let prevented = false;
  listener({ target: target({ remote, local }), preventDefault: () => (prevented = true) });
  return { closed, prevented };
}

test("window.close() closes the tab of a web page", () => {
  assert.deepEqual(closing(b => b.remote), { closed: [0], prevented: true });
});

// Not prevented, the engine closes the whole window with every tab in it.
test("window.close() in an extension's tab closes that tab only", () => {
  assert.deepEqual(closing(b => b.local.contentWindow), { closed: [1], prevented: true });
});

// A page in this process (an extension's tab, the print preview) sends its load events up to
// the window, where they look like the window's own: a handler that stays is run again.
test("the window sets itself up once, whatever pages load inside it", () => {
  let dir = new URL("../content/", import.meta.url);
  for (let name of fs.readdirSync(dir).filter(n => n.endsWith(".js"))) {
    let source = fs.readFileSync(new URL(name, dir), "utf8").replaceAll("\r\n", "\n");
    // one line, or a block up to the line that starts with its closing brace
    for (let [call] of source.matchAll(/^window\.addEventListener\("(?:DOMContentLoaded|load|pageshow)"(?:.*\);$|[\s\S]*?^\}.*$)/gm)) {
      assert.match(call, /\{ once: true \}\)/, name + ": " + call.split("\n")[0]);
    }
  }
});

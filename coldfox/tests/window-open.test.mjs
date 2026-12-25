/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// window.open and target=_blank from pages in the browser's own process (an extension's
// popup, sidebar or tab). Run with: node --test coldfox/tests/
// The engine's side is a stand-in: it asks for a tab and loads the page in it itself.

import test from "node:test";
import assert from "node:assert/strict";
import { App } from "./lib/browser.mjs";

const URL = "https://example.com/help";
const NEWTAB = 3;

async function open(isRemote) {
  let win = await new App().open({ urls: ["https://one.example/"] });
  let before = win.tabs.length;
  let openWindowInfo = { isRemote };
  let context = win.run("window").browserDOMWindow.createContentWindow({ spec: URL }, openWindowInfo, NEWTAB, 0, {});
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

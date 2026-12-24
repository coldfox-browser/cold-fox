/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// A right-click or a link in one window must be handled by that window.
// Run with: node --test coldfox/tests/

import test from "node:test";
import assert from "node:assert/strict";

const owners = new Map(); // handler function -> the window it was written in
globalThis.Cu = { getGlobalForObject: fn => owners.get(fn) };
globalThis.JSWindowActorParent = class {};
const { ColdFoxContextHook } = await import("../components/ContextParent.sys.mjs");

let got = [];
// A window that registers its two handlers, and a tab's browser inside it.
let open = id => {
  let win = new EventTarget();
  win.browsingContext = { id };
  let menu = () => got.push("menu in " + id);
  let link = () => got.push("link in " + id);
  owners.set(menu, win).set(link, win);
  ColdFoxContextHook.onMenu = menu;
  ColdFoxContextHook.onOpenLink = link;
  return { ownerDocument: { defaultView: win } };
};

test("each window gets what happens in its own pages", () => {
  got = [];
  let first = open(1);
  let second = open(2);

  ColdFoxContextHook.onMenu(first, {});
  ColdFoxContextHook.onOpenLink(second, {});
  ColdFoxContextHook.onOpenLink(first, {});

  assert.deepEqual(got, ["menu in 1", "link in 2", "link in 1"]);
});

test("a closed window's handlers are let go", () => {
  got = [];
  let closed = open(3);
  let kept = open(4);
  closed.ownerDocument.defaultView.dispatchEvent(new Event("unload"));

  ColdFoxContextHook.onMenu(closed, {});
  ColdFoxContextHook.onOpenLink(closed, {});
  ColdFoxContextHook.onMenu(kept, {});

  assert.deepEqual(got, ["menu in 4"]);
});

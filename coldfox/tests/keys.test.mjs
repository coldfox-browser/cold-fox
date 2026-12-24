/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Alt+F4 belongs to Windows; F4 alone goes to the address bar.
// Run with: node --test coldfox/tests/

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

function press(key, mods = {}) {
  let focused = false;
  let ctx = vm.createContext({
    window: { addEventListener() {} },
    leaveFullScreen() {},
    ChromeUtils: { importESModule: () => ({ ColdFoxContextHook: {} }) },
    $: id => ({ hidden: true, focus: () => (focused = id === "urlbar") }),
  });
  vm.runInContext(fs.readFileSync(new URL("../content/ui.js", import.meta.url), "utf8"), ctx);
  let prevented = false;
  ctx.onKey({ key, ctrlKey: false, altKey: false, shiftKey: false, target: {}, preventDefault: () => (prevented = true), stopPropagation() {}, ...mods });
  return { focused, prevented };
}

test("Alt+F4 is left to Windows, so the window closes", () => {
  assert.deepEqual(press("F4", { altKey: true }), { focused: false, prevented: false });
});

test("F4 alone focuses the address bar", () => {
  assert.deepEqual(press("F4"), { focused: true, prevented: true });
});

test("the address bar keys with Shift are left to pages and extensions", () => {
  for (let key of ["L", "K", "E"]) {
    assert.deepEqual(press(key, { ctrlKey: true, shiftKey: true }), { focused: false, prevented: false }, "Ctrl+Shift+" + key);
  }
  assert.deepEqual(press("D", { altKey: true, shiftKey: true }), { focused: false, prevented: false });
  assert.deepEqual(press("l", { ctrlKey: true }), { focused: true, prevented: true });
});

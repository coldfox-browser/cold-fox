/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// The permission bar next to sleeping tabs and full screen. Run with:
// node --test "coldfox/tests/*.test.mjs". The Gecko objects are stand-ins.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const source = fs.readFileSync(new URL("../content/permissions.js", import.meta.url), "utf8");

function bar() {
  let left = [];
  let node = { querySelector: () => ({ style: {} }), style: {} };
  let ctx = vm.createContext({
    ChromeUtils: { importESModule: () => ({ ColdFoxPermissions: {} }) },
    ColdFoxFullscreen: { leave: () => left.push(true) },
    document: { fullscreenElement: {}, getElementById: () => ({ getBoundingClientRect: () => ({ left: 0, bottom: 0 }) }) },
    setTimeout: () => 0,
    clearTimeout: () => {},
    selected: null,
  });
  vm.runInContext(source, ctx);
  ctx.ColdFoxPermissionBar.bar = node;
  return { ctx, permissions: ctx.ColdFoxPermissionBar, left };
}

test("a page that waits for an answer is known, so its tab can stay awake", () => {
  let { permissions } = bar();
  let browser = {};
  assert.equal(permissions.asks(browser), false);
  permissions.queue.push({ browser });
  assert.equal(permissions.asks(browser), true);
});

test("a question leaves full screen, where the page draws everything", () => {
  let { permissions, left } = bar();
  permissions.shown = { info: { keys: ["geo"], origin: "https://a.example", embeddedIn: "", canRemember: true } };
  permissions.paint();
  assert.equal(left.length, 1);
});

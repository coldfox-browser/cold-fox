/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// The list under a form field next to Esc and page dialogs.
// Run with: node --test coldfox/tests/

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const source = name => fs.readFileSync(new URL("../content/" + name, import.meta.url), "utf8");

test("Esc closes the list under a field before the find bar and the bookmarks panel", () => {
  let parts = { ctxmenu: { hidden: true }, tabsearch: { hidden: true }, formpopup: { hidden: false }, findbar: { hidden: false }, bookmarks: { hidden: false } };
  let ctx = vm.createContext({
    window: { addEventListener() {} },
    ChromeUtils: { importESModule: () => ({ ColdFoxContextHook: {} }) },
    $: id => parts[id],
  });
  vm.runInContext(source("ui.js"), ctx);
  let prevented = false;
  ctx.onKey({ key: "Escape", target: {}, preventDefault: () => (prevented = true), stopPropagation() {} });
  assert.equal(prevented, false, "the key goes on to the page, which closes its list");
  assert.equal(parts.findbar.hidden, false);
  assert.equal(parts.bookmarks.hidden, false);
});

test("a page dialog on screen closes the list under a field", () => {
  let closed = 0;
  let browser = {};
  let ctx = vm.createContext({
    window: { addEventListener() {} },
    selected: { browser },
    $: () => ({ hidePopup: () => closed++ }),
  });
  vm.runInContext(source("dialogs.js"), ctx);
  ctx.ColdFoxDialogs.sync();
  assert.equal(closed, 0, "no dialog, the list stays");
  ctx.ColdFoxDialogs.items.set({}, { browser, focus: { focus() {} } });
  ctx.ColdFoxDialogs.sync();
  assert.equal(closed, 1);
});

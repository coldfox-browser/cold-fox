/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Keyboard support: arrows in menus and the focus in lists that are rebuilt.
// Run with: node --test "coldfox/tests/*.test.mjs"

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const source = fs.readFileSync(new URL("../content/a11y.js", import.meta.url), "utf8");

function load() {
  let document = { activeElement: null };
  let ctx = vm.createContext({ window: { addEventListener() {} }, document });
  vm.runInContext(source, ctx);
  return { a11y: ctx.ColdFoxA11y, document };
}

// A box of buttons; focusing one makes it the active element.
function box(document, keys) {
  let node = {
    items: [],
    fill(list) {
      this.items = list.map(key => ({ dataset: { key }, focus() { document.activeElement = this; } }));
    },
    contains: n => node.items.includes(n),
    querySelectorAll: () => node.items,
    focus() { document.activeElement = node; },
  };
  node.fill(keys);
  return node;
}

test("arrows walk a menu and wrap at both ends", () => {
  let { a11y, document } = load();
  let menu = box(document, ["a", "b", "c"]);
  let on = () => document.activeElement.dataset.key;
  a11y.arrows(menu, "ArrowDown");
  assert.equal(on(), "a");
  a11y.arrows(menu, "ArrowUp");
  assert.equal(on(), "c");
  a11y.arrows(menu, "ArrowDown");
  assert.equal(on(), "a");
  a11y.arrows(menu, "End");
  assert.equal(on(), "c");
  assert.equal(a11y.arrows(menu, "Enter"), false);
});

test("a rebuilt list keeps the focus on the same control, or else on its neighbour", () => {
  let { a11y, document } = load();
  let list = box(document, ["a", "b", "c"]);
  list.items[1].focus();
  let restore = a11y.keepFocus(list);
  list.fill(["x", "a", "b"]);
  restore();
  assert.equal(document.activeElement.dataset.key, "b");

  restore = a11y.keepFocus(list);
  list.fill(["x", "a"]);
  restore();
  assert.equal(document.activeElement.dataset.key, "a");
});

test("a list redrawn while the focus is elsewhere leaves it there", () => {
  let { a11y, document } = load();
  let list = box(document, ["a"]);
  let elsewhere = {};
  document.activeElement = elsewhere;
  let restore = a11y.keepFocus(list);
  list.fill(["a"]);
  restore();
  assert.equal(document.activeElement, elsewhere);
});

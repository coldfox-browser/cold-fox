/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// An extension must never take one window's tab for another's.
// Run with: node --test coldfox/tests/

import test from "node:test";
import assert from "node:assert/strict";

const { ExtBridge } = await import("../components/ExtBridge.sys.mjs");

test("tab ids do not repeat and only the host window's tabs are reported", () => {
  let got = [];
  ExtBridge.onTab((type, tab) => got.push(tab.id));
  let open = tabs => {
    let tab = { id: ExtBridge.newTabId(), list: tabs };
    tabs.push(tab);
    return tab;
  };
  let hostTabs = [];
  let otherTabs = [];
  ExtBridge.host = { tabs: hostTabs };
  let a = open(hostTabs);
  let b = open(otherTabs);
  assert.notEqual(a.id, b.id);

  ExtBridge.emitTab("updated", b);
  ExtBridge.emitTab("updated", a);
  hostTabs.splice(0, 1); // a tab is reported as removed after it left the list
  ExtBridge.emitTab("removed", a);
  assert.deepEqual(got, [a.id, a.id]);
});

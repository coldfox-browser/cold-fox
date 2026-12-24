/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// What a private window keeps to itself. Run with: node --test coldfox/tests/

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { ExtBridge } from "../components/ExtBridge.sys.mjs";

const hostOf = isPrivate => ({ window: { browsingContext: { usePrivateBrowsing: isPrivate } } });
const tabOf = isPrivate => ({ node: { ownerDocument: { documentElement: { hasAttribute: () => isPrivate } } } });

test("extensions never get a private window", () => {
  let normal = hostOf(false);
  ExtBridge.host = normal;
  ExtBridge.host = hostOf(true);
  assert.equal(ExtBridge.host, normal);
});

test("extensions hear nothing about private tabs", () => {
  let heard = [];
  let listener = (type, tab) => heard.push(tab);
  ExtBridge.onTab(listener);
  let normal = tabOf(false);
  ExtBridge.emitTab("created", tabOf(true));
  ExtBridge.emitTab("created", normal);
  ExtBridge.offTab(listener);
  assert.deepEqual(heard, [normal]);
});

test("a private window is not listed with the normal ones", () => {
  const source = fs.readFileSync(new URL("../content/private.js", import.meta.url), "utf8");
  for (let [usePrivateBrowsing, type] of [[true, "coldfox:private"], [false, undefined]]) {
    let attributes = {};
    vm.runInNewContext(source, {
      window: { browsingContext: { usePrivateBrowsing } },
      document: { documentElement: { setAttribute: (name, value) => (attributes[name] = value) } },
    });
    assert.equal(attributes.windowtype, type);
  }
});

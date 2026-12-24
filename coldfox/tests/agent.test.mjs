/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// An AI agent must not get a picture of a page with a password field.
// Run with: node --test coldfox/tests/

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

function host({ frames, allowed = false }) {
  let pictures = 0;
  let canvas = { getContext: () => ({ drawImage() {} }), toDataURL: () => "data:image/jpeg;base64,abc" };
  let wg = {
    drawSnapshot: async () => (pictures++, { width: 1, height: 1 }),
    browsingContext: {
      getAllBrowsingContextsInSubtree: () =>
        frames.map(sensitive => ({ currentWindowGlobal: { getActor: () => ({ sendQuery: async () => sensitive }) } })),
    },
  };
  let ctx = vm.createContext({
    Services: { prefs: { getBoolPref: (name, def) => (name === "coldfox.agent.sensitive" ? allowed : def) } },
    document: { createElementNS: () => canvas },
    selected: { browser: { browsingContext: { currentWindowGlobal: wg }, currentURI: { spec: "https://bank.example/" } } },
    console: { error() {} },
  });
  let code = fs.readFileSync(new URL("../content/agent.js", import.meta.url), "utf8");
  let agent = vm.runInContext(code + "\nColdFoxAgent;", ctx);
  return { host: agent.host(), pictures: () => pictures };
}

test("no screenshot when any frame has a password field", async () => {
  let h = host({ frames: [false, true] });
  await assert.rejects(h.host.screenshot(), /password field/);
  assert.equal(h.pictures(), 0);
});

test("a page without one, or with the setting on, is captured", async () => {
  assert.equal(await host({ frames: [false] }).host.screenshot(), "abc");
  assert.equal(await host({ frames: [true], allowed: true }).host.screenshot(), "abc");
});

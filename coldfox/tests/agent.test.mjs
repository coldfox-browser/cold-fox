/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// An AI agent must get neither a picture nor the text of a page with a password field.
// Run with: node --test coldfox/tests/

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

function host({ frames, allowed = false }) {
  let pictures = 0;
  let canvas = { getContext: () => ({ drawImage() {} }), toDataURL: () => "data:image/jpeg;base64,abc" };
  let wg = {
    getActor: () => ({ sendQuery: async () => ({ url: "https://bank.example/", title: "Bank", sensitive: false, text: "balance" }) }),
    drawSnapshot: async () => (pictures++, { width: 1, height: 1 }),
    browsingContext: {
      getAllBrowsingContextsInSubtree: () =>
        frames.map(sensitive => ({ currentWindowGlobal: { getActor: () => ({ sendQuery: async () => sensitive }) } })),
    },
  };
  let ctx = vm.createContext({
    PRIVATE: false,
    Services: { prefs: { getBoolPref: (name, def) => (name === "coldfox.agent.sensitive" ? allowed : def) } },
    document: { createElementNS: () => canvas },
    selected: { id: 1, browser: { browsingContext: { currentWindowGlobal: wg }, currentURI: { spec: "https://bank.example/" } } },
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

test("no text when a frame has a password field, unless the setting is on", async () => {
  let data = await host({ frames: [false, true] }).host.readTab();
  assert.equal(data.sensitive, true);
  assert.equal(data.text, undefined);
  assert.match(data.note, /password field/);
  assert.equal((await host({ frames: [false] }).host.readTab()).text, "balance");
  assert.equal((await host({ frames: [true], allowed: true }).host.readTab()).text, "balance");
});

function ask(input) {
  let code = fs.readFileSync(new URL("../components/AgentChild.sys.mjs", import.meta.url), "utf8");
  let Child = vm.runInContext(code.replace("export class", "class") + "\nColdFoxAgentChild;", vm.createContext({ JSWindowActorChild: class {} }));
  let child = new Child();
  child.document = { querySelectorAll: selector => (selector === "input" ? [input] : []) };
  return child.receiveMessage({ name: "sensitive" });
}

test("a shown password is still a password field", () => {
  let field = (hasBeenTypePassword, autocomplete = null) => ({ hasBeenTypePassword, getAttribute: () => autocomplete });
  assert.equal(ask(field(true)), true);
  assert.equal(ask(field(false, "section-login Current-Password")), true);
  assert.equal(ask(field(false, "new-password")), true);
  assert.equal(ask(field(false, "username")), false);
  assert.equal(ask(field(false)), false);
});

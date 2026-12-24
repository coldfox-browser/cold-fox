/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Nothing is granted without an answer. Run with: node --test coldfox/tests/

import test from "node:test";
import assert from "node:assert/strict";

const ALLOW = 1, DENY = 2, SESSION = 1;
const stored = new Map();
globalThis.Components = { ID: x => x };
globalThis.Services = {
  perms: {
    ALLOW_ACTION: ALLOW,
    DENY_ACTION: DENY,
    EXPIRE_SESSION: SESSION,
    testExactPermissionFromPrincipal: (p, k) => stored.get(p.origin + " " + k)?.action || 0,
    addFromPrincipal: (p, k, action, expire = 0) => stored.set(p.origin + " " + k, { action, expire }),
  },
};
const { ColdFoxPermissions } = await import("../components/Permissions.sys.mjs");

const principal = url => ({
  isContentPrincipal: url !== "null",
  origin: url,
  originNoSuffix: url,
  schemeIs: s => url.startsWith(s + ":"),
});

// A tab whose person answers every prompt with `reply`.
function tab(reply) {
  let asked = [];
  let bar = { ask: async (b, info) => (asked.push(info), reply) };
  let browser = {
    browsingContext: { currentWindowGlobal: {} },
    ownerDocument: { defaultView: { ColdFoxPermissionBar: bar } },
  };
  return { browser, asked };
}

const site = principal("https://site.example");
const frame = principal("https://frame.example");
const decide = (t, o = {}) => ColdFoxPermissions.decide(t.browser, { keys: ["camera"], requester: site, owner: site, unsafeDelegation: false, ...o });

test("a prompt that goes unanswered or is blocked grants nothing", async () => {
  stored.clear();
  assert.equal(await decide(tab(null)), false);
  let t = tab({ allow: false, remember: false });
  assert.equal(await decide(t), false);
  assert.equal(await decide(t), false);
  assert.equal(t.asked.length, 1, "a blocked page is not asked again");
  assert.equal(stored.size, 0);
});

test("only a remembered answer is stored, and it is honoured", async () => {
  stored.clear();
  assert.equal(await decide(tab({ allow: true, remember: false })), true);
  assert.equal(stored.size, 0);
  assert.equal(await decide(tab({ allow: true, remember: true })), true);
  let t = tab(null);
  assert.equal(await decide(t), true);
  assert.equal(t.asked.length, 0);
  // Camera alone being allowed does not hand out the microphone with it.
  assert.equal(await decide(t, { keys: ["camera", "microphone"] }), false);
  assert.equal(t.asked.length, 1);
});

test("a remembered block wins without a prompt", async () => {
  stored.clear();
  assert.equal(await decide(tab({ allow: false, remember: true })), false);
  let t = tab({ allow: true, remember: true });
  assert.equal(await decide(t), false);
  assert.equal(t.asked.length, 0);
});

test("a frame is named, and a wildcard frame cannot use or create a remembered grant", async () => {
  stored.clear();
  let t = tab({ allow: true, remember: true });
  await decide(t, { requester: frame });
  assert.deepEqual([t.asked[0].origin, t.asked[0].embeddedIn], [frame.origin, site.origin]);
  t = tab({ allow: true, remember: true });
  stored.clear();
  stored.set(site.origin + " camera", { action: ALLOW });
  await decide(t, { requester: frame, unsafeDelegation: true });
  assert.equal(t.asked.length, 1);
  assert.equal(t.asked[0].canRemember, false);
  stored.clear();
  await decide(tab({ allow: true, remember: true }), { requester: frame, unsafeDelegation: true });
  assert.equal(stored.size, 0);
});

test("pages that cannot be named are refused without a prompt", async () => {
  stored.clear();
  for (let bad of [principal("null"), principal("moz-extension://abc")]) {
    let t = tab({ allow: true, remember: true });
    assert.equal(await decide(t, { requester: bad, owner: bad }), false);
    assert.equal(t.asked.length, 0);
  }
});

test("notifications allowed once last until Cold Fox closes", async () => {
  stored.clear();
  await decide(tab({ allow: true, remember: false }), { keys: ["desktop-notification"] });
  assert.deepEqual(stored.get(site.origin + " desktop-notification"), { action: ALLOW, expire: SESSION });
});

test("what a private window remembered is not listed", () => {
  const entry = (origin, privateBrowsingId) => ({ type: "geo", principal: { origin, privateBrowsingId, schemeIs: s => origin.startsWith(s + ":") } });
  Services.perms.all = [entry("https://open.example", 0), entry("https://secret.example", 1)];
  assert.deepEqual(ColdFoxPermissions.list().map(p => p.principal.origin), ["https://open.example"]);
});

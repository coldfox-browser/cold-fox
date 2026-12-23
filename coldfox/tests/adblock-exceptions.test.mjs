/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Exceptions, unknown options, overlapping updates and leading-dot rules.
// Run with: node --test coldfox/tests/

import test from "node:test";
import assert from "node:assert/strict";

const files = new Map();
let clock = 0;
globalThis.ChromeUtils = { importESModule: () => ({ setTimeout }) };
globalThis.PathUtils = { profileDir: "profile", join: (...parts) => parts.join("/") };
globalThis.IOUtils = {
  exists: async p => files.has(p),
  stat: async p => ({ lastModified: files.get(p).time }),
  readUTF8: async p => files.get(p).text,
  writeUTF8: async (p, text) => void files.set(p, { text, time: ++clock }),
  makeDirectory: async () => {},
};
globalThis.Services = { env: { get: () => "1" }, prefs: { getStringPref: () => "https://lists.example/a.txt" } };

// A blocker with its own empty tables for each test.
let copies = 0;
async function blocker(list = "") {
  let { AdBlock } = await import("../components/AdBlock.sys.mjs?copy=" + ++copies);
  AdBlock._load(list);
  return AdBlock;
}

const uri = url => {
  let u = new URL(url);
  return { scheme: u.protocol.slice(0, -1), host: u.hostname, pathQueryRef: u.pathname + u.search };
};
const TYPE = { script: 2, image: 3, stylesheet: 4, ping: 10, xhr: 11 };
const ask = (AdBlock, url, type, third = true) => AdBlock.shouldBlock(uri(url), { type: TYPE[type], thirdParty: () => third });

test("an exception with options allows only what it names", async () => {
  let AdBlock = await blocker(`
||ads.example^
@@||ads.example^$script
||cdn.example^
@@||cdn.example^$third-party
||log.example^
@@||log.example^$image
@@||log.example^$ping
`);
  assert.equal(ask(AdBlock, "https://ads.example/a.js", "script"), false);
  assert.equal(ask(AdBlock, "https://static.ads.example/a.js", "script"), false);
  assert.equal(ask(AdBlock, "https://ads.example/a.png", "image"), true);
  assert.equal(ask(AdBlock, "https://cdn.example/a.js", "script", true), false);
  assert.equal(ask(AdBlock, "https://cdn.example/a.js", "script", false), true);
  assert.equal(ask(AdBlock, "https://log.example/1", "image"), false);
  assert.equal(ask(AdBlock, "https://log.example/1", "ping"), false);
  assert.equal(ask(AdBlock, "https://log.example/1", "xhr"), true);
});

test("an exception without options still allows everything", async () => {
  let AdBlock = await blocker("||ok.example^\n@@||ok.example^\n||also.example^\n@@||also.example^$important");
  assert.equal(ask(AdBlock, "https://ok.example/a.png", "image"), false);
  assert.equal(ask(AdBlock, "https://also.example/a.png", "image"), false);
});

test("rules and exceptions with unknown options are skipped", async () => {
  let unknown = ["1p", "~3p", "first-party", "strict1p", "beacon", "popunder", "method=POST", "script,1p", "~third-party"];
  let AdBlock = await blocker(unknown.map((o, i) => `||r${i}.example^$${o}\n||r${i}.example/x$${o}`).join("\n"));
  for (let i = 0; i < unknown.length; i++) {
    assert.equal(ask(AdBlock, `https://r${i}.example/x`, "script", false), false, unknown[i]);
    assert.equal(ask(AdBlock, `https://r${i}.example/x`, "script", true), false, unknown[i]);
  }
  assert.equal(AdBlock.ruleCount, 0);
  AdBlock._load("||e.example^\n@@||e.example^$csp\n@@||e.example^$genericblock");
  assert.equal(ask(AdBlock, "https://e.example/a.js", "script"), true);
});

test("options that change nothing here keep the rule", async () => {
  let AdBlock = await blocker("||a.example^$important\n||b.example^$all\n||c.example/Ad$match-case\n||d.example^$script,important");
  assert.equal(ask(AdBlock, "https://a.example/x", "image"), true);
  assert.equal(ask(AdBlock, "https://b.example/x", "image"), true);
  assert.equal(ask(AdBlock, "https://c.example/Ad", "image"), true);
  assert.equal(ask(AdBlock, "https://d.example/x", "script"), true);
  assert.equal(ask(AdBlock, "https://d.example/x", "image"), false);
});

test("rules for a leading-dot host are not counted or stored", async () => {
  let AdBlock = await blocker(".com/hit$ping\n.ads.controller.js$script\n||.dot.example^");
  assert.equal(AdBlock.ruleCount, 0);
  assert.equal(AdBlock._domains.size + AdBlock._limited.size + AdBlock._paths.size, 0);
});

test("limited exceptions survive the saved index, and an older index is rebuilt", async () => {
  let list = "||ads.example^\n@@||ads.example^$script\n";
  let first = await blocker(list);
  first._builtinRules = 0;
  await IOUtils.writeUTF8("list", list);
  await first._saveIndex("index");
  let second = await blocker();
  assert.equal(await second._loadIndex("list", "index"), true);
  assert.equal(ask(second, "https://ads.example/a.js", "script"), false);
  assert.equal(ask(second, "https://ads.example/a.png", "image"), true);
  await IOUtils.writeUTF8("index", JSON.stringify({ ...JSON.parse(files.get("index").text), v: 2 }));
  assert.equal(await (await blocker())._loadIndex("list", "index"), false);
});

// Big enough to be parsed in several slices.
const bigList = Array.from({ length: 6000 }, (_, i) => `||h${i}.example^$third-party\n||h${i}.example/ads/`).join("\n");

// A blocker as init() leaves it, before the downloaded list is read.
async function started() {
  let AdBlock = await blocker("builtin.example");
  AdBlock._builtinRules = AdBlock.ruleCount;
  return AdBlock;
}

test("overlapping updates share one download and load the list once", async () => {
  let downloads = 0;
  globalThis.fetch = async () => (downloads++, { ok: true, text: async () => bigList });
  let expected = await (await started()).update();
  downloads = 0;
  let AdBlock = await started();
  let results = await Promise.all([AdBlock.update(), AdBlock.update()]);
  assert.deepEqual(results, [expected, expected]);
  assert.equal(downloads, 1);
  assert.equal(AdBlock._paths.get("h0.example").length, 1);
  assert.equal(AdBlock._limited.get("h0.example").length, 1);
  // A later update starts over instead of returning the old result.
  assert.equal(await AdBlock.update(), expected);
  assert.equal(downloads, 2);
});

test("an update during the startup parse does not load the old list on top", async () => {
  globalThis.fetch = async () => ({ ok: true, text: async () => bigList });
  let expected = await (await started()).update();
  files.delete("profile/adblock-index.json");
  let AdBlock = await started();
  AdBlock.ready = AdBlock._loadListLater();
  assert.equal(await AdBlock.update(), expected);
  await AdBlock.ready;
  assert.equal(AdBlock.ruleCount, expected);
  assert.equal(AdBlock._paths.get("h0.example").length, 1);
});

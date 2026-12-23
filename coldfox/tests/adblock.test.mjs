/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Filter rules block what they say and no more. Run with: node --test coldfox/tests/

import test from "node:test";
import assert from "node:assert/strict";

globalThis.ChromeUtils = { importESModule: () => ({ setTimeout }) };
const { AdBlock } = await import("../components/AdBlock.sys.mjs");

AdBlock._load(`
||tracker.example^$third-party
||cdn.example^$script,image
||media.example^$~image
||site.example/ads/$xmlhttprequest,third-party
||always.example^
||facebook.net^$third-party
`);

const uri = url => {
  let u = new URL(url);
  return { scheme: u.protocol.slice(0, -1), host: u.hostname, pathQueryRef: u.pathname + u.search };
};
const TYPE = { script: 2, image: 3, stylesheet: 4, xhr: 11, fetch: 20 };
const ask = (url, type, third) => AdBlock.shouldBlock(uri(url), { type: TYPE[type], thirdParty: () => third });

test("a third-party rule leaves the site's own files alone", () => {
  assert.equal(ask("https://tracker.example/x.js", "script", true), true);
  assert.equal(ask("https://static.tracker.example/x.js", "script", false), false);
  assert.equal(ask("https://facebook.net/x.js", "script", false), false);
});

test("a rule for some kinds of request blocks only those", () => {
  assert.equal(ask("https://cdn.example/a.js", "script", true), true);
  assert.equal(ask("https://cdn.example/a.png", "image", true), true);
  assert.equal(ask("https://cdn.example/a.css", "stylesheet", true), false);
  assert.equal(ask("https://media.example/a.js", "script", true), true);
  assert.equal(ask("https://media.example/a.png", "image", true), false);
});

test("path rules keep their limits, and fetch counts as xmlhttprequest", () => {
  assert.equal(ask("https://site.example/ads/1", "fetch", true), true);
  assert.equal(ask("https://site.example/ads/1", "xhr", false), false);
  assert.equal(ask("https://site.example/ads/1", "image", true), false);
  assert.equal(ask("https://site.example/news", "xhr", true), false);
});

test("plain rules still block everything, and limits survive the saved index", async () => {
  assert.equal(ask("https://always.example/a.css", "stylesheet", false), true);
  assert.equal(AdBlock.shouldBlock(uri("https://tracker.example/x")), true);
  let written;
  globalThis.IOUtils = { writeUTF8: async (p, t) => (written = t), exists: async () => true, stat: async () => ({ lastModified: 1 }), readUTF8: async () => written };
  await AdBlock._saveIndex("index");
  AdBlock._domains.clear();
  AdBlock._limited.clear();
  AdBlock._paths.clear();
  assert.equal(await AdBlock._loadIndex("list", "index"), true);
  assert.equal(ask("https://tracker.example/x.js", "script", false), false);
  assert.equal(ask("https://tracker.example/x.js", "script", true), true);
  assert.equal(ask("https://site.example/ads/1", "xhr", false), false);
});

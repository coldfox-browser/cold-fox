/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Downloaded filter lists refresh themselves once a week. The lists come from a
// server on this computer. Run with: node --test coldfox/tests/

import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";

const DAY = 24 * 60 * 60 * 1000;
const LIST = "profile/adblock-list.txt";

const answers = {}; // path -> [status, body]
let requests = [];
const server = http.createServer((req, res) => {
  requests.push(req.url);
  let [status, body] = answers[req.url] || [404, ""];
  res.writeHead(status).end(body);
});
await new Promise(r => server.listen(0, "127.0.0.1", r));
const base = "http://127.0.0.1:" + server.address().port;
test.after(() => server.close());

const files = new Map(); // path -> { text, lastModified }
const timers = [];
globalThis.ChromeUtils = {
  // long waits are only recorded, so the test does not sit through them
  importESModule: () => ({
    setTimeout: (fn, ms) => (ms < 1000 ? setTimeout(fn, ms) : timers.push(ms)),
    setInterval: (fn, ms) => timers.push(ms),
  }),
};
globalThis.Services = { prefs: { getStringPref: () => base + "/a.txt\n" + base + "/b.txt" }, env: { get: () => "" } };
globalThis.PathUtils = { profileDir: "profile", join: (...p) => p.join("/") };
globalThis.IOUtils = {
  exists: async p => files.has(p),
  stat: async p => ({ lastModified: files.get(p).lastModified }),
  readUTF8: async p => files.get(p).text,
  writeUTF8: async (p, text) => void files.set(p, { text, lastModified: Date.now() }),
  makeDirectory: async () => {},
};
const { AdBlock } = await import("../components/AdBlock.sys.mjs");
AdBlock.ready = Promise.resolve();
AdBlock._builtinRules = 0;

const blocks = host => AdBlock.shouldBlock({ scheme: "https", host, pathQueryRef: "/" });
const serve = (a, b) => {
  answers["/a.txt"] = a;
  answers["/b.txt"] = b;
  requests = [];
};
const savedDaysAgo = days => {
  AdBlock.updated = Date.now() - days * DAY;
};

test("lists younger than a week are left alone", async () => {
  serve([200, "||new-a.example^"], [200, "||new-b.example^"]);
  savedDaysAgo(6);
  await AdBlock.refreshIfOld();
  assert.deepEqual(requests, []);
});

test("lists older than a week are downloaded and used", async () => {
  serve([200, "[Adblock Plus 2.0]\n||new-a.example^"], [200, "! title\n||new-b.example^"]);
  savedDaysAgo(8);
  await AdBlock.refreshIfOld();
  assert.equal(requests.length, 2);
  assert.equal(blocks("new-a.example"), true);
  assert.equal(blocks("new-b.example"), true);
  assert.ok(Date.now() - AdBlock.updated < DAY);
  await AdBlock.refreshIfOld();
  assert.equal(requests.length, 2);
});

test("a failed or partial download keeps the saved lists and is tried again", async () => {
  let saved = files.get(LIST).text;
  for (let broken of [[500, ""], [200, ""], [200, "<!doctype html><title>Sign in to Wi-Fi</title>"]]) {
    serve([200, "||other.example^"], broken);
    savedDaysAgo(8);
    let before = AdBlock.updated;
    await AdBlock.refreshIfOld();
    assert.equal(requests.length, 2);
    assert.equal(files.get(LIST).text, saved);
    assert.equal(AdBlock.updated, before);
    assert.equal(blocks("new-b.example"), true);
  }
});

test("with nothing saved yet, one list is better than none", async () => {
  serve([200, "||only.example^"], [500, ""]);
  AdBlock.updated = 0;
  await AdBlock.refreshIfOld();
  assert.equal(blocks("only.example"), true);
  assert.ok(AdBlock.updated > 0);
});

test("updates asked for at the same time download once", async () => {
  serve([200, "||new-a.example^"], [200, "||new-b.example^"]);
  savedDaysAgo(8);
  await Promise.all([AdBlock.update(), AdBlock.refreshIfOld(), AdBlock.update()]);
  assert.equal(requests.length, 2);
});

test("the age of the saved lists is read at start and the check is scheduled", async () => {
  let when = Date.now() - 3 * DAY;
  files.set(LIST, { text: "||kept.example^", lastModified: when });
  Services.env = { get: () => "" };
  Services.prefs.getBoolPref = () => true;
  Services.prefs.addObserver = () => {};
  Services.obs = { addObserver: () => {} };
  Services.io = { getProtocolHandler: () => ({ QueryInterface: () => ({ setSubstitution() {} }) }), newFileURI: () => null };
  Services.dirsvc = { get: () => ({ append() {} }) };
  globalThis.Ci = {};
  globalThis.ChromeUtils.registerWindowActor = () => {};
  AdBlock.updated = 0;
  await AdBlock.init();
  await AdBlock.ready;
  assert.equal(AdBlock.updated, when);
  assert.deepEqual(timers, [60 * 1000, 6 * 60 * 60 * 1000]);
});

test("a damaged index does not lose the saved list", async t => {
  t.mock.method(console, "error", () => {});
  let index = "profile/adblock-index.json";
  for (let damaged of ['{"v":3,"domains":["a.exa', "", "null", '{"v":3}', '{"v":3,"domains":5}']) {
    let { AdBlock: fresh } = await import("../components/AdBlock.sys.mjs?damaged=" + encodeURIComponent(damaged));
    fresh._writeGenericCss = async () => {};
    files.set(LIST, { text: "||listed.example^", lastModified: 1 });
    files.set(index, { text: damaged, lastModified: 2 });
    await fresh._loadListLater();
    assert.equal(fresh.shouldBlock({ scheme: "https", host: "listed.example", pathQueryRef: "/" }), true, damaged);
    assert.equal(JSON.parse(files.get(index).text).v, 3, "and the index is made again");
  }
});

/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Cold Fox's own version number and the "new version" notice. Nothing is sent anywhere: the
// answer GitHub would give is made up here. Run with: node coldfox/tests/run.mjs version

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const prefs = new Map();
const get = (name, def) => (prefs.has(name) ? prefs.get(name) : def);
const set = (name, value) => prefs.set(name, value);
const timers = [];
const cleared = new Set();
globalThis.ChromeUtils = {
  importESModule: () => ({
    setTimeout: (fn, ms) => timers.push({ fn, ms }),
    setInterval: (fn, ms) => timers.push({ fn, ms, every: true }),
    clearTimeout: id => cleared.add(id),
  }),
};
// as in the engine's system modules, which have no window
AbortSignal.timeout = () => {
  throw new Error("AbortSignal.timeout: Could not find window.");
};
globalThis.Services = { prefs: { getBoolPref: get, getIntPref: get, getStringPref: get, setBoolPref: set, setIntPref: set, setStringPref: set } };

const asked = [];
let answer;
globalThis.fetch = async (url, options) => {
  asked.push({ url, options });
  return answer();
};
const release = tag => () => ({ ok: true, status: 200, json: async () => ({ tag_name: tag }) });

const { ColdFoxUpdates, VERSION, isNewer } = await import("../components/Updates.sys.mjs");

const DAY = 86400_000;
const read = path => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");

function fresh(t) {
  prefs.clear();
  asked.length = 0;
  t.mock.timers.enable({ apis: ["Date"], now: 1_800_000_000_000 });
}

test("Cold Fox has its own version number, and the installer carries the same one", () => {
  assert.match(VERSION, /^\d+\.\d+\.\d+$/);
  assert.equal(read("../../installer/Cargo.toml").match(/^version = "(.+)"$/m)[1], VERSION);
});

test("versions compare number by number", () => {
  assert.ok(isNewer("0.10.0", "0.9.0"));
  assert.ok(isNewer("1.0", "0.9.9"));
  assert.ok(isNewer("0.2.1", "0.2"));
  assert.ok(!isNewer("0.2.0", "0.2"));
  assert.ok(!isNewer("0.1.0", "0.2.0"));
});

test("a newer release is noticed, asked for without cookies and at most once a day", async t => {
  fresh(t);
  answer = release("v99.0.0");
  await Promise.all([ColdFoxUpdates.check(), ColdFoxUpdates.check()]);
  await ColdFoxUpdates.check();
  assert.equal(asked.length, 1);
  assert.equal(asked[0].url, "https://api.github.com/repos/coldfox-browser/cold-fox/releases/latest");
  assert.equal(asked[0].options.credentials, "omit");
  assert.equal(ColdFoxUpdates.newer, "99.0.0");
  t.mock.timers.tick(DAY - 1000);
  await ColdFoxUpdates.check();
  assert.equal(asked.length, 1);
  t.mock.timers.tick(1000);
  answer = release("v" + VERSION);
  await ColdFoxUpdates.check();
  assert.equal(asked.length, 2);
  assert.equal(ColdFoxUpdates.newer, "");
  assert.equal(ColdFoxUpdates.latest, VERSION);
});

test("a request that gets no answer is given up after half a minute", async t => {
  fresh(t);
  t.mock.method(console, "warn", () => {});
  timers.length = 0;
  answer = () => new Promise((resolve, reject) => asked.at(-1).options.signal.addEventListener("abort", () => reject(new Error("aborted"))));
  let done = ColdFoxUpdates.check();
  assert.deepEqual(timers.map(x => x.ms), [30000]);
  timers[0].fn();
  await done;
  assert.ok(cleared.has(1));
  assert.equal(ColdFoxUpdates.latest, "");
});

test("switched off: nothing is asked and no notice shows", async t => {
  fresh(t);
  answer = release("v99.0.0");
  set("coldfox.update.latest", "99.0.0");
  set("coldfox.update.check", false);
  await ColdFoxUpdates.check();
  assert.equal(asked.length, 0);
  assert.equal(ColdFoxUpdates.newer, "");
  set("coldfox.update.check", true);
  await ColdFoxUpdates.check();
  assert.equal(asked.length, 1);
  assert.equal(ColdFoxUpdates.newer, "99.0.0");
});

test("a failed or odd answer changes nothing and is not retried until the next day", async t => {
  fresh(t);
  t.mock.method(console, "warn", () => {});
  set("coldfox.update.latest", "99.0.0");
  let bad = [
    () => { throw new TypeError("NetworkError"); },
    () => ({ ok: false, status: 403, json: async () => ({ tag_name: "v100.0.0" }) }),
    release("nightly"),
    release("v100.0.0-rc1"),
    release('<img src="x">'),
    release("v1" + "0".repeat(200000) + ".0"), // would fill the settings row
    release(undefined),
  ];
  for (answer of bad) {
    let before = asked.length;
    await ColdFoxUpdates.check();
    await ColdFoxUpdates.check();
    assert.equal(asked.length, before + 1);
    assert.equal(ColdFoxUpdates.newer, "99.0.0");
    t.mock.timers.tick(DAY);
  }
});

test("a time of asking from the future does not stop the checks", async t => {
  fresh(t);
  answer = release("v99.0.0");
  set("coldfox.update.asked", Math.floor(Date.now() / 1000) + 30 * 86400);
  await ColdFoxUpdates.check();
  assert.equal(asked.length, 1);
});

test("it starts once for the program, and every window asks it to", () => {
  timers.length = 0;
  ColdFoxUpdates.start();
  ColdFoxUpdates.start();
  assert.deepEqual(timers.map(x => [x.ms, !!x.every]), [[60000, false], [3600000, true]]);
  assert.match(read("../content/main.js"), /ColdFoxUpdates\.start\(\)/);
  assert.match(read("../components/moz.build"), /"Updates\.sys\.mjs"/);
});

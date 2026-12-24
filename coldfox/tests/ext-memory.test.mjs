/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// The per-extension memory limit. Measuring is expensive, so it only happens when there
// is an extension to measure. Run with: node --test coldfox/tests/

import test from "node:test";
import assert from "node:assert/strict";

let addons = [];
globalThis.ChromeUtils = {
  importESModule: url => url.includes("AddonManager")
    ? { AddonManager: { getAddonsByTypes: async () => addons, getAddonByID: async id => addons.find(a => a.id === id) } }
    : { setInterval, setTimeout, clearTimeout },
};
globalThis.Services = { prefs: { getIntPref: (name, def) => def }, wm: { getMostRecentWindow: () => null } };

const { ExtManager } = await import("../components/ExtManager.sys.mjs");

// The engine's memory reporter: a request made while one is running is dropped without an answer.
let reporting = false;
let reports = 0;
globalThis.Cc = { "@mozilla.org/memory-reporter-manager;1": { getService: () => ({
  getReports(handler, data, finished) {
    if (reporting) {
      return;
    }
    reporting = true;
    reports++;
    setImmediate(() => {
      reporting = false;
      finished.callback();
    });
  },
}) } };
globalThis.Ci = {};

const measureForReal = ExtManager.measure.bind(ExtManager);

test("two questions at once share one report, and both are answered", async () => {
  let answers = await Promise.all([measureForReal(), measureForReal()]);
  assert.equal(reports, 1);
  assert.equal(answers.length, 2);
  await measureForReal();
  assert.equal(reports, 2);
});

let measured = 0;
ExtManager.measure = async () => (measured++, new Map(addons.map(a => [a.id, a.bytes])));
const addon = (id, mb, isActive = true) => ({ id, name: id, type: "extension", isActive, bytes: mb * 1048576,
  disable() { this.isActive = false; } });

test("no running extension: nothing is measured", async () => {
  addons = [];
  assert.deepEqual(await ExtManager.enforce(), []);
  addons = [addon("off", 500, false), { ...addon("built-in", 500), isBuiltin: true }];
  assert.deepEqual(await ExtManager.enforce(), []);
  assert.equal(measured, 0);
});

test("a running extension over the limit is still switched off", async () => {
  addons = [addon("small", 20), addon("big", 400)];
  assert.deepEqual(await ExtManager.enforce(), ["big"]);
  assert.equal(addons[1].isActive, false);
  assert.equal(measured, 1);
});

test("the list measures only when something is running", async () => {
  measured = 0;
  addons = [addon("off", 500, false)];
  assert.deepEqual((await ExtManager.list()).map(a => [a.name, a.mb, a.enabled]), [["off", 0, false]]);
  assert.equal(measured, 0);
  addons = [addon("on", 3)];
  assert.equal((await ExtManager.list())[0].mb, 3);
  assert.equal(measured, 1);
});

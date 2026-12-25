/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// The blocked-ads counter and installs from web pages belong to the window the page is
// in. Run with: node --test coldfox/tests/

import test from "node:test";
import assert from "node:assert/strict";

const observers = new Map(); // topic -> observer
const installListeners = [];
let recent = null; // the window used last

globalThis.ChromeUtils = {
  importESModule: url => url.includes("AddonManager")
    ? { AddonManager: { addInstallListener: l => installListeners.push(l) } }
    : { setTimeout, setInterval },
};
globalThis.Services = {
  obs: { addObserver: (o, topic) => observers.set(topic, o) },
  wm: { getMostRecentWindow: () => recent },
};

const { AdBlock } = await import("../components/AdBlock.sys.mjs");
const { ExtManager } = await import("../components/ExtManager.sys.mjs");

const log = [];
function openWindow(name) {
  let win = {
    coldfoxAdBlocked: () => log.push(name + " counts"),
    coldfoxInstallUI: {
      confirm: async () => (log.push(name + " asks"), true),
      added: () => log.push(name + " says added"),
      failed: () => log.push(name + " says failed"),
    },
  };
  ExtManager.watchWebInstalls(); // every window does this when it opens
  return win;
}
const first = openWindow("first");
const second = openWindow("second");
const tabIn = win => ({ documentGlobal: win });
const notify = (topic, data) => observers.get(topic).observe({ wrappedJSObject: data }, topic);

test("each window counts what is blocked in its own pages", () => {
  log.length = 0;
  AdBlock.onBlock(tabIn(first), 1);
  AdBlock.onBlock(tabIn(second), 1);
  assert.deepEqual(log, ["first counts", "second counts"]);
});

test("the window with the page asks before installing", async () => {
  log.length = 0;
  recent = first;
  let done = [];
  for (let win of [second, first]) {
    await new Promise(resolve => notify("webextension-permission-prompt",
      { target: tabIn(win), info: { addon: { name: "x" }, resolve: () => resolve(done.push("ok")), reject: resolve } }));
  }
  notify("addon-install-failed", { browser: tabIn(second) });
  assert.deepEqual(log, ["second asks", "first asks", "second says failed"]);
  assert.equal(done.length, 2);
});

test("news about an install goes to a window that is still open", () => {
  log.length = 0;
  recent = second; // the first window was closed
  installListeners.forEach(l => l.onInstallEnded({}, { type: "extension", name: "x" }));
  installListeners.forEach(l => l.onInstallEnded({ existingAddon: {} }, { type: "extension", name: "x" })); // an update says nothing
  notify("addon-install-failed", {});
  assert.equal(installListeners.length, 1);
  assert.deepEqual(log, ["second says added", "second says failed"]);
});

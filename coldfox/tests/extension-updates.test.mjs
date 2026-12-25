/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Extensions and the engine's security data kept current: the things Firefox does in its own
// front end. Run with: node coldfox/tests/run.mjs extension-updates

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { App } from "./lib/browser.mjs";

const observers = new Map(); // topic -> observer
let addons = [];
const addon = (id, version = "1.0") => ({ id, name: id, version, type: "extension", isActive: false,
  uninstall: async () => (addons = addons.filter(a => a.id !== id)) });
// The engine's wording: only some permissions are worth a line.
const WORDS = { history: "Access browsing history", downloads: "Download files" };

globalThis.ChromeUtils = {
  importESModule: url => url.includes("AddonManager")
    ? { AddonManager: { PENDING_UNINSTALL: 4, getAddonsByTypes: async () => addons, getAddonByID: async id => addons.find(a => a.id === id) } }
    : url.endsWith("/Extension.sys.mjs")
      ? { ExtensionData: { formatPermissionStrings: ({ permissions, type }) => {
        assert.equal(type, "update");
        return { msgs: permissions.permissions.map(p => WORDS[p]).filter(Boolean), dataCollectionPermissions: {} };
      } } }
      : { setInterval: () => 1, setTimeout, clearTimeout },
};
globalThis.Services = {
  prefs: { getIntPref: (name, def) => def, getBoolPref: (name, def) => def },
  obs: { addObserver: (o, topic) => observers.set(topic, o) },
  wm: { getMostRecentWindow: () => null },
};

const { ExtManager } = await import("../components/ExtManager.sys.mjs");
ExtManager.start();
const told = [];
ExtManager.onUpdateWaiting = name => told.push(name);

// The engine asking whether an update may have what it wants.
function ask(id, version, permissions, from = "1.0") {
  let answer = [];
  observers.get("webextension-update-permission-prompt").observe({ wrappedJSObject: {
    existingAddon: { id, version: from },
    addon: { name: id, version },
    permissions: { origins: [], permissions },
    resolve: () => answer.push("yes"),
    reject: () => answer.push("no"),
  } });
  return answer;
}

test("installed extensions are checked at addons.mozilla.org, under Firefox's application id", () => {
  let prefs = readFileSync(new URL("../app/profile/coldfox.js", import.meta.url), "utf8");
  for (let [name, host] of [["extensions.update.url", "versioncheck"], ["extensions.update.background.url", "versioncheck-bg"]]) {
    let url = prefs.match(new RegExp('^pref\\("' + name.replaceAll(".", "\\.") + '", "([^"]+)"\\);', "m"))?.[1];
    assert.ok(url?.startsWith("https://" + host + ".addons.mozilla.org/"), name);
    // the service answers Cold Fox's own id with HTTP 400
    assert.match(url, /&appID=%7Bec8030f7-c20a-464f-9b0e-13a3a9e97384%7D&/);
    assert.match(url, /[?&]id=%ITEM_ID%&version=%ITEM_VERSION%&/);
  }
});

test("an update that asks for nothing new worth a warning goes on by itself", () => {
  assert.deepEqual(ask("quiet", "2.0", ["storage"]), ["yes"]);
  assert.equal(ExtManager.updates.size, 0);
  assert.deepEqual(told, []);
});

test("an update that asks for more waits until the person says yes or no", async () => {
  addons = [addon("greedy")];
  let answer = ask("greedy", "2.0", ["history", "storage"]);
  assert.deepEqual(answer, []);
  assert.deepEqual(told, ["greedy"]);
  assert.equal((await ExtManager.list())[0].update, "2.0");

  let shown;
  await ExtManager.reviewUpdate("greedy", async (name, lines) => (shown = [name, ...lines], false));
  assert.deepEqual(shown, ["greedy", "Access browsing history"]);
  assert.deepEqual(answer, ["no"]);
  assert.equal((await ExtManager.list())[0].update, "");

  // the next daily check offers it again: listed, but not announced a second time
  answer = ask("greedy", "2.0", ["history"]);
  assert.deepEqual(told, ["greedy"]);
  await ExtManager.reviewUpdate("greedy", async () => true);
  await ExtManager.reviewUpdate("greedy", async () => true);
  assert.deepEqual(answer, ["yes"]);
});

test("removing an extension drops its waiting update, and a question answered late changes nothing", async () => {
  addons = [addon("gone")];
  let answer = ask("gone", "3.0", ["downloads"]);
  await ExtManager.reviewUpdate("gone", async () => {
    await ExtManager.remove("gone"); // in another window, while this one is asking
    return true;
  });
  assert.deepEqual(answer, ["no"]);
  assert.equal(ExtManager.updates.size, 0);
});

test("a later update takes the place of the one still waiting", async () => {
  addons = [addon("newer")];
  let first = ask("newer", "2.0", ["history"]);
  let second = ask("newer", "2.1", ["history"]);
  assert.deepEqual(first, ["no"]);
  assert.equal((await ExtManager.list())[0].update, "2.1");
  // and one that needs no question leaves nothing to say yes to
  let third = ask("newer", "2.2", ["storage"]);
  assert.deepEqual([second, third], [["no"], ["yes"]]);
  assert.equal(ExtManager.updates.size, 0);
});

test("yes is not taken for an extension that has changed since the question", async () => {
  // a newer version installed by hand: the old update would put 2.0 back over 3.0
  addons = [addon("byhand")];
  let answer = ask("byhand", "2.0", ["history"]);
  addons = [addon("byhand", "3.0")];
  assert.equal((await ExtManager.list())[0].update, "");
  assert.deepEqual(answer, ["no"]);

  // removed by the engine or by itself: the update would install it again
  for (let change of [() => (addons = []), () => (addons = [addon("byhand", "3.0")]),
    () => (addons[0].pendingOperations = 4)]) {
    addons = [addon("byhand")];
    answer = ask("byhand", "2.0", ["history"]);
    change();
    await ExtManager.reviewUpdate("byhand", async () => assert.fail("asked"));
    assert.deepEqual(answer, ["no"]);
  }

  // changed while the question was on the screen
  addons = [addon("byhand")];
  answer = ask("byhand", "2.0", ["history"]);
  await ExtManager.reviewUpdate("byhand", async () => (addons = [], true));
  assert.deepEqual(answer, ["no"]);
});

test("a question that cannot be put into words is a no", t => {
  t.mock.method(console, "error", () => {});
  let answer = [];
  observers.get("webextension-update-permission-prompt").observe({ wrappedJSObject: {
    reject: () => answer.push("no"), resolve: () => answer.push("yes"),
  } });
  assert.deepEqual(answer, ["no"]);
});

test("a window starts the revocation lists and the blocked extensions list, as Firefox's front end does", async () => {
  let app = new App();
  await app.open();
  app.idle.splice(0).forEach(fn => fn());
  assert.deepEqual(app.started, ["block lists", "certificate revocation", "blocked extensions"]);
  assert.deepEqual(app.errors, []);
});

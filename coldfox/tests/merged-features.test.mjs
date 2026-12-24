/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Where two features meet: pinned tabs with private windows. Run with:
// node --test "coldfox/tests/*.test.mjs". The Gecko objects are stand-ins.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const read = path => fs.readFileSync(new URL("../" + path, import.meta.url), "utf8");

// One window's ui.js. `windows` are all the normal windows, `disk` is pinned.json.
function open({ windows = [], disk = [], bridge = {}, isPrivate = false }) {
  let writes = [];
  let opened = [];
  let ExtBridge = Object.assign(bridge, { readPinned: async () => disk });
  let ctx = vm.createContext({
    PRIVATE: isPrivate,
    ExtBridge,
    window: { addEventListener() {} },
    SETTINGS_URL: "coldfox://settings",
    ChromeUtils: { importESModule: () => ({ ColdFoxContextHook: {} }) },
    Services: { wm: { getEnumerator: () => windows } },
    PathUtils: { profileDir: "profile", join: (...p) => p.join("/") },
    IOUtils: {
      readJSON: async () => disk,
      writeUTF8: async (path, json) => writes.push(JSON.parse(json).map(p => p.url)),
    },
    setInterval: () => {},
    console,
  });
  vm.runInContext(read("content/ui.js") + "\nvar tabs = [];", ctx);
  ctx.newTab = url => {
    let tab = { url, title: url };
    ctx.tabs.push(tab);
    opened.push(url);
    return tab;
  };
  ctx.pinTab = tab => (tab.pinned = true);
  return { ctx, writes, opened };
}

const pinned = url => ({ pinnedTabs: () => [{ url, title: url }] });

test("a private window neither opens nor saves pinned tabs", async () => {
  let w = open({ isPrivate: true, disk: [{ url: "https://a.example/" }], bridge: { pinnedReady: true } });
  await w.ctx.restorePinned();
  w.ctx.savePinned();
  assert.deepEqual(w.opened, []);
  assert.deepEqual(w.writes, []);
});

test("a window opened after all normal ones were closed brings the pinned tabs back", async () => {
  let bridge = { pinnedReady: true, pinnedSaved: Promise.resolve([{ url: "https://a.example/", done: true }]) };
  let w = open({ bridge, disk: [{ url: "https://a.example/" }] });
  await w.ctx.restorePinned();
  assert.deepEqual(w.opened, ["https://a.example/"]);
});

test("one more window next to an open one does not copy the pinned tabs", async () => {
  let bridge = { pinnedReady: true, pinnedSaved: Promise.resolve([{ url: "https://a.example/", done: true }]) };
  let w = open({ bridge, windows: [pinned("https://a.example/")], disk: [{ url: "https://a.example/" }] });
  await w.ctx.restorePinned();
  assert.deepEqual(w.opened, []);
});

test("the last normal window still counts while it closes", () => {
  let last = { closed: true, ...pinned("https://a.example/") };
  let w = open({ windows: [], bridge: { pinnedReady: true } }); // no longer listed
  w.ctx.savePinned(last);
  assert.deepEqual(w.writes, [["https://a.example/"]]);
});

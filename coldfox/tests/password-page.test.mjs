/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// The list of saved passwords in Settings. All passwords here are made up.
// Run with: node --test coldfox/tests/

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { Document } from "./lib/fake-dom.mjs";

const source = readFileSync(new URL("../content/passwords.js", import.meta.url), "utf8");

const login = (guid, origin, username, password) => ({
  guid, origin, username, password,
  QueryInterface() {
    return this;
  },
  clone() {
    return { ...this };
  },
});

const settle = async () => {
  for (let i = 0; i < 10; i++) {
    await new Promise(resolve => setImmediate(resolve));
  }
};

async function load({ signIn = true } = {}) {
  let document = new Document();
  let world = {
    signIn, asked: [], copied: [], removed: [], logged: [], picked: null, exported: [], imported: [],
    now: 1000,
    logins: [
      login("2", "https://zoo.example", "zed", "made-up-zed"),
      login("1", "https://apple.example", "amy", "made-up-amy"),
    ],
    report: [],
    importError: null,
  };
  const modules = {
    "resource://gre/modules/OSKeyStore.sys.mjs": {
      OSKeyStore: {
        async ensureLoggedIn(message, caption, win, makeKey) {
          assert.equal(makeKey, false);
          world.asked.push(message);
          return { authenticated: world.signIn };
        },
      },
    },
    "resource://gre/modules/LoginExport.sys.mjs": { LoginExport: { exportAsCSV: async path => world.exported.push(path) } },
    "resource://gre/modules/LoginCSVImport.sys.mjs": {
      LoginCSVImport: {
        async importFromCSV(path) {
          world.imported.push(path);
          if (world.importError) {
            throw Object.assign(new Error("secret in the message"), { errorType: world.importError });
          }
          return world.report;
        },
      },
    },
    "resource://gre/modules/PrivateBrowsingUtils.sys.mjs": { PrivateBrowsingUtils: {} },
    "resource:///modules/PasswordPrompter.sys.mjs": { registerPasswordPrompter() {} },
  };
  let context = {
    window: {},
    document,
    Date: { now: () => world.now },
    console: { error: (...a) => world.logged.push(a.join(" ")), log: (...a) => world.logged.push(a.join(" ")) },
    Ci: { nsILoginMetaInfo: {} },
    ColdFoxA11y: { keepFocus: () => () => {} },
    ChromeUtils: { importESModule: url => modules[url] },
    el: (tag, attrs = {}, ...kids) => {
      let e = document.createElement(tag);
      for (let [k, v] of Object.entries(attrs)) {
        k === "text" ? (e.textContent = v) : e.setAttribute(k, v);
      }
      e.append(...kids);
      return e;
    },
    Services: {
      logins: {
        getAllLogins: async () => [...world.logins],
        removeLoginAsync: async l => {
          world.removed.push(l.guid);
          world.logins = world.logins.filter(x => x.guid !== l.guid);
        },
        modifyLoginAsync: async (old, n) => {
          if (world.logins.some(x => x.guid !== old.guid && x.origin === n.origin && x.username === n.username)) {
            throw new Error("This login already exists.");
          }
          world.logins = world.logins.map(x => (x.guid === old.guid ? n : x));
        },
      },
    },
  };
  vm.runInNewContext(source + "\nthis.page = ColdFoxPasswordPage;", context);
  context.page.copy = text => world.copied.push(text);
  context.page.pickFile = async () => world.picked;
  let ui = context.page.build();
  await ui.refresh();

  let all = sel => ui.node.querySelectorAll(sel);
  let one = sel => ui.node.querySelector(sel);
  let rows = () => one(".pwlist").querySelectorAll(".pwrow");
  let text = () => one(".pwlist").textContent;
  let press = async (label, row = 0) => {
    let b = rows()[row].querySelectorAll("button").find(x => x.textContent === label);
    assert.ok(b, "no button " + label);
    b.click();
    await settle();
  };
  let click = async sel => {
    one(sel).click();
    await settle();
  };
  let type = (sel, value) => {
    one(sel).value = value;
    one(sel).emit("input");
  };
  return { world, ui, all, one, rows, text, press, click, type, note: () => all(".pwnote").at(-1).textContent };
}

test("the engine's test switch that skips the Windows sign-in is locked off", () => {
  const prefs = readFileSync(new URL("../app/profile/coldfox.js", import.meta.url), "utf8");
  assert.match(prefs, /^pref\("toolkit\.osKeyStore\.unofficialBuildOnlyLogin", "", locked\);/m);
});

test("sorted by site, passwords hidden, search looks at site and username only", async () => {
  let p = await load();
  assert.match(p.rows()[0].textContent, /apple\.example/);
  assert.doesNotMatch(p.text(), /made-up/);
  p.type(".pwsearch", "ZED");
  assert.equal(p.rows().length, 1);
  p.type(".pwsearch", "apple");
  assert.match(p.text(), /amy/);
  p.type(".pwsearch", "made-up");
  assert.equal(p.rows().length, 0);
  assert.match(p.text(), /No saved password matches/);
});

test("show and copy ask for the Windows sign-in; refused means nothing", async () => {
  let p = await load({ signIn: false });
  await p.press("Show");
  await p.press("Copy");
  await p.press("Edit");
  assert.equal(p.world.asked.length, 3);
  assert.doesNotMatch(p.text(), /made-up/);
  assert.deepEqual(p.world.copied, []);
  assert.equal(p.all(".pwpass").length, 0);
});

test("a sign-in holds five minutes, and coming back to Settings hides the password", async () => {
  let p = await load();
  await p.press("Show");
  assert.match(p.text(), /made-up-amy/);
  await p.press("Copy");
  assert.deepEqual(p.world.copied, ["made-up-amy"]);
  assert.equal(p.world.asked.length, 1);
  await p.ui.refresh();
  assert.doesNotMatch(p.text(), /made-up/);
  p.world.now += 5 * 60 * 1000 + 1;
  await p.press("Copy");
  assert.equal(p.world.asked.length, 2);
});

test("an open edit does not keep its password past the sign-in", async () => {
  let p = await load();
  await p.press("Edit");
  await p.ui.refresh();
  assert.equal(p.one(".pwpass").value, "made-up-amy");
  p.world.now += 5 * 60 * 1000 + 1;
  await p.ui.refresh();
  assert.equal(p.all(".pwpass").length, 0);
});

test("edit changes the login, and says why it cannot", async () => {
  let p = await load();
  await p.press("Edit");
  p.type(".pwpass", "");
  await p.click(".pwsave");
  assert.match(p.one(".pwerror").textContent, /empty/);
  p.type(".pwpass", "made-up-new");
  p.type(".pwname", "amelia");
  await p.click(".pwsave");
  assert.deepEqual(p.world.logins.map(l => [l.username, l.password]).sort(), [["amelia", "made-up-new"], ["zed", "made-up-zed"]]);
  assert.equal(p.note(), "Password updated.");

  p.world.logins.push(login("3", "https://apple.example", "bob", "made-up-bob"));
  await p.ui.refresh();
  await p.press("Edit");
  p.type(".pwname", "bob");
  await p.click(".pwsave");
  assert.match(p.one(".pwerror").textContent, /that username/);
});

test("remove asks once more", async () => {
  let p = await load();
  await p.press("Remove");
  assert.deepEqual(p.world.removed, []);
  await p.press("Really remove?");
  assert.deepEqual(p.world.removed, ["1"]);
  assert.equal(p.rows().length, 1);
});

test("export warns first and asks for the sign-in every time", async () => {
  let p = await load();
  await p.press("Show");
  p.world.picked = "out.csv";
  await p.click(".pwexport");
  assert.equal(p.one(".pwwarn").hidden, false);
  assert.match(p.one(".pwwarn").textContent, /readable text/);
  assert.deepEqual(p.world.exported, []);
  await p.click(".pwexportgo");
  assert.equal(p.world.asked.length, 2);
  assert.deepEqual(p.world.exported, ["out.csv"]);
  assert.equal(p.one(".pwwarn").hidden, true);

  p.world.signIn = false;
  await p.click(".pwexport");
  await p.click(".pwexportgo");
  assert.equal(p.world.exported.length, 1);
});

test("import counts what happened; errors and logs carry no secret", async () => {
  let p = await load();
  await p.click(".pwimport");
  assert.deepEqual(p.world.imported, [], "cancelled file chooser");
  p.world.picked = "in.csv";
  p.world.report = ["added", "added", "modified", "no_change", "error_missing_field"].map(result => ({ result }));
  await p.click(".pwimport");
  assert.match(p.note(), /2 added, 1 updated, 1 kept as they were, 1 skipped/);
  p.world.importError = "FILE_FORMAT_ERROR";
  await p.click(".pwimport");
  assert.match(p.note(), /url, username and password/);

  p.world.logins[0].clone = () => {
    throw new Error("made-up-zed leaked");
  };
  await p.press("Edit", 1);
  await p.click(".pwsave");
  assert.ok(p.world.logged.length);
  assert.doesNotMatch(p.world.logged.join("\n"), /made-up|secret/);
});

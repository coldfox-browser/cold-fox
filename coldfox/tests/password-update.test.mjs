/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// A password change form without a username field must not guess the account.
// Run with: node --test coldfox/tests/

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const source = readFileSync(new URL("../content/passwords.js", import.meta.url), "utf8");

const login = (username, password) => ({
  origin: "https://example.org", formActionOrigin: "https://example.org",
  username, password, usernameField: username && "user", passwordField: "pass",
  clone() {
    return { ...this };
  },
});

function element(className, textContent = "") {
  return { className, textContent, hidden: false, remove() {} };
}

// Loads passwords.js with a stand-in for the bar and the engine's login storage.
function load(accounts) {
  let buttons = [element("pw-yes"), element("pw-never"), element("pw-no")];
  let text = element("pw-text");
  let bar = {
    hidden: true,
    querySelector: sel => [text, ...buttons].find(e => "." + e.className === sel),
    querySelectorAll: sel => buttons.filter(e => "." + e.className === sel),
  };
  let add = button => {
    button.remove = () => buttons.splice(buttons.indexOf(button), 1);
  };
  bar.querySelector(".pw-never").before = button => {
    add(button);
    buttons.splice(buttons.findIndex(b => b.className === "pw-never"), 0, button);
  };
  let saved = [];
  let context = {
    window: {},
    console,
    showToast() {},
    sfx() {},
    el: (tag, attrs) => element(attrs.class, attrs.text),
    Services: { logins: { modifyLoginAsync: async (old, n) => saved.push([old.username, n.username, n.password]) } },
    ChromeUtils: {
      importESModule: () => ({
        PrivateBrowsingUtils: { isBrowserPrivate: () => false },
        LoginManagerParent: { searchAndDedupeLogins: async () => accounts },
      }),
    },
  };
  vm.runInNewContext(source + "\nthis.passwords = ColdFoxPasswords;", context);
  context.passwords.bar = bar;
  let shown = () => buttons.filter(b => !b.hidden && b.className !== "pw-no" && b.className !== "pw-never");
  let press = async label => {
    await shown().find(b => b.textContent === label).onclick();
  };
  return { passwords: context.passwords, shown: () => shown().map(b => b.textContent), press, saved };
}

const tick = () => new Promise(r => setImmediate(r));

test("several accounts: the person picks one, nothing is updated by guess", async () => {
  let accounts = [login("alice", "a"), login("bob", "b")];
  let ui = load(accounts);
  // The engine passes no username, and the old login is only the first one saved.
  ui.passwords.ask({}, login("", "new"), accounts[0], false);
  await tick();

  assert.deepEqual(ui.shown(), ["alice", "bob"]);
  await ui.press("bob");
  assert.deepEqual(ui.saved, [["bob", "bob", "new"]]);
});

test("one account: Update keeps its username", async () => {
  let accounts = [login("alice", "a")];
  let ui = load(accounts);
  ui.passwords.ask({}, login("", "new"), accounts[0], false);
  await tick();

  assert.deepEqual(ui.shown(), ["Update"]);
  await ui.press("Update");
  assert.deepEqual(ui.saved, [["alice", "alice", "new"]]);
});

test("closing the bar removes the account buttons", async () => {
  let accounts = [login("alice", "a"), login("bob", "b")];
  let ui = load(accounts);
  ui.passwords.ask({}, login("", "new"), accounts[0], false);
  await tick();
  ui.passwords.hide();

  assert.deepEqual(ui.shown(), []);
});

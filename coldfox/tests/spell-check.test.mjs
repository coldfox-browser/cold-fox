/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Which text gets underlined without a Polish dictionary, and which languages are used.
// Run with: node --test coldfox/tests/

import test from "node:test";
import assert from "node:assert/strict";
import { textLanguage, shouldCheck, activeDictionaries, hasPolish, toggledLanguages } from "../components/SpellCheck.sys.mjs";

test("Polish is recognised with and without Polish letters", () => {
  assert.equal(textLanguage("Cześć, to jest bardzo długa wiadomość"), "pl");
  assert.equal(textLanguage("witam chcialbym zapytac czy paczka bedzie jutro"), "pl");
  assert.equal(textLanguage("Zapraszam na przerwę"), "pl");
});

test("English stays English, also with a Polish name in it", () => {
  assert.equal(textLanguage("this is a wrng sentence with teh words"), "en");
  assert.equal(textLanguage("I spoke with Łukasz and he is happy about the plan"), "en");
  assert.equal(textLanguage("I'm sure it's fine"), "en");
});

test("a word or two tells nothing", () => {
  assert.equal(textLanguage(""), "");
  assert.equal(textLanguage(undefined), "");
  assert.equal(textLanguage("helo"), "");
});

test("the end of a long text decides", () => {
  assert.equal(textLanguage("this is the old part ".repeat(100) + "a to jest już nowa część wiadomości ".repeat(60)), "pl");
});

test("Polish text is never checked as English", () => {
  for (let polishUser of [true, false]) {
    for (let pageLang of ["en", "pl", "", undefined]) {
      assert.equal(shouldCheck({ text: "to jest moja wiadomość", pageLang, polishUser }), false);
      assert.equal(shouldCheck({ text: "this is my message", pageLang, polishUser }), true);
    }
  }
});

test("when the words do not tell", () => {
  assert.equal(shouldCheck({ text: "helo", pageLang: "en", polishUser: false }), true);
  assert.equal(shouldCheck({ text: "helo", pageLang: "pl-PL", polishUser: false }), false);
  assert.equal(shouldCheck({ text: "Zapraszam", pageLang: "en", polishUser: true }), false);
});

test("an empty or stale choice means every installed language", () => {
  assert.deepEqual(activeDictionaries(["en-US", "pl"], ""), ["en-US", "pl"]);
  assert.deepEqual(activeDictionaries(["en-US"], "de"), ["en-US"]);
  assert.deepEqual(activeDictionaries(["en-US", "pl"], "pl"), ["pl"]);
  assert.equal(hasPolish(["en-US", "pl-PL"]), true);
  assert.equal(hasPolish(["en-US", "pl"]), true);
  assert.equal(hasPolish(["en-US", "pt-PT"]), false);
});

test("ticking and unticking languages", () => {
  assert.equal(toggledLanguages(["en-US", "pl"], "", "pl"), "en-US");
  assert.equal(toggledLanguages(["en-US", "pl"], "en-US", "pl"), "");
  // the last one stays
  assert.equal(toggledLanguages(["en-US", "pl"], "pl", "pl"), "pl");
});

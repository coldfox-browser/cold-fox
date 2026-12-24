/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// The find bar: match count, highlight all and match case. The engine's finder is a
// stand-in that records what it was asked. Run with: node --test coldfox/tests/

import test from "node:test";
import assert from "node:assert/strict";
import { App, plain } from "./lib/browser.mjs";

function finderFor(browser) {
  let calls = [];
  let listener = null;
  let finder = {
    calls,
    answer: (name, data) => listener["on" + name](data),
    addResultListener: l => (listener = l),
    fastFind: text => calls.push(["find", text, finder.case]),
    findAgain: (text, backwards) => calls.push(["again", text, backwards]),
    highlight: (on, text) => calls.push(["highlight", on, text]),
    onHighlightAllChange: on => calls.push(["all", on]),
    removeSelection: () => calls.push(["unselect"]),
    set caseSensitive(on) {
      finder.case = on;
    },
  };
  browser.finder = finder;
  return finder;
}

async function searching(text = "fox", options = {}) {
  let app = new App(options);
  let win = await app.open({ urls: ["https://a.example/"] });
  let finder = finderFor(win.selected.browser);
  win.run("openFind()");
  type(win, text);
  return { app, win, finder };
}

function type(win, text) {
  win.$("find-input").value = text;
  win.$("find-input").emit("input", {});
}

const count = win => win.$("find-count").textContent;

test("the bar shows which match of how many", async () => {
  let { win, finder } = await searching();
  assert.deepEqual(plain(finder.calls), [["find", "fox", false]]);
  finder.answer("FindResult", { result: 0, searchString: "fox" });
  finder.answer("MatchesCountResult", { searchString: "fox", current: 2, total: 5, limit: 1000 });
  assert.equal(count(win), "2 of 5");
  finder.answer("MatchesCountResult", { searchString: "fox", current: 0, total: -1, limit: 1000 });
  assert.equal(count(win), "More than 1000");
});

test("a late answer about older text or another tab changes nothing", async () => {
  let { win, finder } = await searching();
  finder.answer("MatchesCountResult", { searchString: "fo", current: 1, total: 9 });
  assert.equal(count(win), "");
  win.run("newTab('https://b.example/')");
  finder.answer("MatchesCountResult", { searchString: "fox", current: 1, total: 9 });
  assert.equal(count(win), "");
});

test("match case searches again and is remembered", async () => {
  let { app, win, finder } = await searching("Fox");
  win.$("find-case").emit("click", {});
  assert.equal(win.$("find-case").getAttribute("aria-pressed"), "true");
  assert.deepEqual(plain(finder.calls.at(-1)), ["find", "Fox", true]);
  assert.equal(app.prefs.get("coldfox.find.case"), true);

  let other = await app.open();
  other.run("openFind()");
  assert.equal(other.$("find-case").getAttribute("aria-pressed"), "true");
});

test("highlight all marks and unmarks the matches", async () => {
  let { app, win, finder } = await searching();
  win.$("find-all").emit("click", {});
  assert.equal(win.$("find-all").getAttribute("aria-pressed"), "true");
  assert.equal(app.prefs.get("findbar.highlightAll"), true);
  assert.deepEqual(plain(finder.calls.slice(-2)), [["all", true], ["highlight", true, "fox"]]);
  win.$("find-all").emit("click", {});
  assert.equal(app.prefs.get("findbar.highlightAll"), false);
  assert.deepEqual(plain(finder.calls.slice(-2)), [["all", false], ["highlight", false, "fox"]]);
});

test("emptying the box or closing the bar takes the marks away", async () => {
  let { win, finder } = await searching();
  finder.answer("FindResult", { result: 1, searchString: "fox" });
  type(win, "");
  assert.equal(count(win), "");
  assert.deepEqual(plain(finder.calls.slice(-2)), [["unselect"], ["highlight", false, ""]]);
  finder.calls.length = 0;
  win.run("closeFind()");
  assert.deepEqual(plain(finder.calls), [["unselect"], ["highlight", false, ""]]);
});

test("F3 after closing the bar shows it again", async () => {
  let { win, finder } = await searching();
  win.run("closeFind()");
  win.events.emit("keydown", { key: "F3", shiftKey: false, target: {}, preventDefault() {}, stopPropagation() {} });
  assert.equal(win.$("findbar").hidden, false);
  assert.deepEqual(plain(finder.calls.at(-1)), ["again", "fox", false]);
});

test("a new page in the tab clears the old count", async () => {
  let { win, finder } = await searching();
  finder.answer("MatchesCountResult", { searchString: "fox", current: 1, total: 3 });
  win.selected.browser.arrive("https://a.example/next");
  assert.equal(count(win), "");
});

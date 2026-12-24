/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// A page process that dies, and a script that never ends.
// Run with: node coldfox/tests/run.mjs

import test from "node:test";
import assert from "node:assert/strict";
import { App } from "./lib/browser.mjs";

const A = "https://a.example/";
const B = "https://b.example/";
const C = "https://c.example/";

// Three pages, the last one on screen.
async function three() {
  let app = new App();
  app.titles = { [A]: "Page A", [B]: "Page B", [C]: "Page C" };
  let win = await app.open({ urls: [A, B, C] });
  let [a, b, c] = win.tabs;
  return { app, win, a, b, c };
}

// What the engine says when a process dies: one event for each <browser> that showed it.
const crash = (win, browser, event = {}) => win.events.emit("oop-browser-crashed", { target: browser, isTopFrame: true, ...event });

test("a crashed tab keeps its address and title and says what happened", async () => {
  let { win, c } = await three();
  crash(win, c.browser);
  assert.equal(c.browser, null);
  assert.equal(c.crashed, "crashed");
  assert.equal(c.node.hasAttribute("crashed"), true);
  assert.equal(c.node.hasAttribute("sleeping"), false);
  assert.equal(win.selected, c);
  assert.equal(c.title, "Page C");
  assert.equal(win.$("urlbar").value, C);
  assert.equal(win.$("crashpage").hidden, false);
  assert.equal(win.$("crash-title").textContent, "This tab crashed");
  assert.equal(win.$("crash-url").textContent, C);
  assert.match(c.node.getAttribute("aria-label"), /crashed/);
});

test("the other tabs go on as before", async () => {
  let { win, a, b, c } = await three();
  crash(win, c.browser);
  win.run("selectTab(tabs[0])");
  assert.equal(win.$("crashpage").hidden, true);
  assert.ok(a.browser && b.browser);
  assert.equal(a.sleeping, false);
});

test("opening a crashed tab does not load it again by itself", async () => {
  let { win, app, b, c } = await three();
  crash(win, b.browser); // in the background
  assert.equal(win.$("crashpage").hidden, true);
  win.run("selectTab(tabs[1])");
  await app.tick(60000);
  assert.equal(b.browser, null);
  assert.equal(win.$("crashpage").hidden, false);
  win.run("selectTab(tabs[2])");
  assert.equal(win.$("crashpage").hidden, true);
  assert.ok(c.browser);
});

for (let [how, act] of [
  ["the panel's button", win => win.$("crash-reload").emit("click", {})],
  ["the toolbar's button", win => win.$("reload").emit("click", {})],
  ["F5", win => win.run("reloadSelected()")],
]) {
  test("Reload brings the page back with its history: " + how, async () => {
    let { win, app, c } = await three();
    win.run("load(tabs[2], 'https://c.example/two')");
    crash(win, c.browser);
    act(win);
    await app.tick(0);
    assert.equal(c.crashed, null);
    assert.equal(c.sleeping, false);
    assert.equal(c.node.hasAttribute("crashed"), false);
    assert.equal(c.browser.currentURI.spec, "https://c.example/two");
    assert.deepEqual([...c.browser.history.entries], [C, "https://c.example/two"]);
    assert.equal(c.browser.docShellIsActive, true);
    assert.equal(c.browser.hidden, false);
    assert.equal(win.$("crashpage").hidden, true);
  });
}

test("another address opened in a crashed tab loads that one, not the page that crashed", async () => {
  let { win, app, c } = await three();
  crash(win, c.browser);
  win.run("wake(selected); load(selected, 'https://d.example/')");
  await app.tick(0);
  assert.deepEqual([...c.browser.loads], ["https://d.example/"]);
  assert.equal(c.crashed, null);
});

test("a frame from another site crashing leaves the tab alone", async () => {
  let { win, c } = await three();
  let browser = c.browser;
  crash(win, browser, { isTopFrame: false });
  assert.equal(c.browser, browser);
  assert.ok(!c.crashed);
});

test("a crashed tab is saved for the next start and can be closed and reopened", async () => {
  let { win, app, c } = await three();
  crash(win, c.browser);
  assert.deepEqual(Array.from(win.run("sessionTabs()"), t => t.url), [A, B, C]);
  win.$("crash-close").emit("click", {});
  assert.equal(win.tabs.length, 2);
  win.run("reopenClosedTab()");
  await app.tick(0);
  assert.equal(win.selected.url, C);
});

test("pinning a crashed tab leaves it crashed", async () => {
  let { win, c } = await three();
  crash(win, c.browser);
  win.run("pinTab(tabs[2], true)");
  assert.equal(c.browser, null);
  assert.equal(c.crashed, "crashed");
});

test("a tab whose process dies while it is asked about leaving is closed", async () => {
  let { win, app, c } = await three();
  let browser = c.browser;
  browser.hasBeforeUnload = true;
  let answer;
  browser.asyncPermitUnload = () => new Promise(resolve => (answer = resolve));
  win.run("closeTab(tabs[2])");
  await app.tick(0);
  crash(win, browser);
  answer({ permitUnload: false });
  await app.tick(0);
  assert.equal(win.tabs.includes(c), false);
  assert.equal(win.prompts.length, 0);
});

test("after the program's files were replaced there is no Reload to offer", async () => {
  let { win, c } = await three();
  win.events.emit("oop-browser-buildid-mismatch", { target: c.browser, isTopFrame: true });
  assert.equal(win.$("crash-title").textContent, "Cold Fox was updated");
  assert.equal(win.$("crash-reload").hidden, true);
});

// ---------- scripts that never end ----------

// The engine's report about a script that runs in one tab's page. Tabs of the same site
// share a process: give them the same childID first.
function hang(app, tab) {
  tab.browser.frameLoader ||= { childID: tab.browser.browsingContext.id };
  let childID = tab.browser.frameLoader.childID;
  let report = {
    scriptBrowser: tab.browser,
    stopped: 0,
    QueryInterface: () => report,
    isReportForBrowserOrChildren: loader => loader?.childID === childID,
    terminateScript: () => report.stopped++,
  };
  report.say = (topic = "process-hang-report") => app.observers.filter(o => o.topic === topic).forEach(o => o.fn(report, topic));
  report.say();
  return report;
}

const bar = win => (win.$("hangbar").hidden ? null : win.$("hang-text").textContent);

test("a page that does not answer gets a bar, only over its own tab", async () => {
  let { win, app, c } = await three();
  hang(app, c);
  assert.equal(bar(win), "This page is not responding.");
  win.run("selectTab(tabs[0])");
  assert.equal(bar(win), null);
  win.run("selectTab(tabs[2])");
  assert.equal(bar(win), "This page is not responding.");
});

test("Stop ends the script and takes the bar away", async () => {
  let { win, app, c } = await three();
  let report = hang(app, c);
  win.$("hang-stop").emit("click", {});
  assert.equal(report.stopped, 1);
  assert.equal(bar(win), null);
});

test("Wait hides the bar for a while, then asks again", async () => {
  let { win, app, c } = await three();
  let report = hang(app, c);
  win.$("hang-wait").emit("click", {});
  assert.equal(bar(win), null);
  report.say();
  assert.equal(bar(win), null, "the next report does not bring it back at once");
  await app.tick(11000);
  assert.equal(bar(win), "This page is not responding.");
  assert.equal(report.stopped, 0);
});

test("a script that ends by itself takes the bar with it", async () => {
  let { win, app, c } = await three();
  hang(app, c).say("clear-hang-report");
  assert.equal(bar(win), null);
});

test("a tab of the same process says which page holds it up", async () => {
  let { win, app, a, c } = await three();
  a.browser.frameLoader = { childID: 7 };
  c.browser.frameLoader = { childID: 7 };
  let report = hang(app, a);
  assert.equal(bar(win), "\u201cPage A\u201d is not responding and holds up this tab.");
  win.$("hang-stop").emit("click", {});
  assert.equal(report.stopped, 1);
});

test("closing a tab that is only held up leaves the other page's script alone", async () => {
  let { win, app, a, c } = await three();
  a.browser.frameLoader = { childID: 7 };
  c.browser.frameLoader = { childID: 7 };
  let report = hang(app, a);
  win.run("closeTab(tabs[2])");
  assert.equal(report.stopped, 0);
});

test("a script in another window is named as that", async () => {
  let { win, app, c } = await three();
  let report = hang(app, c);
  report.scriptBrowser = {};
  report.say();
  assert.equal(bar(win), "A page in another window is not responding and holds up this tab.");
});

test("closing a tab whose script is stuck stops the script", async () => {
  let { win, app, c } = await three();
  let report = hang(app, c);
  win.run("closeTab(tabs[2])");
  assert.equal(report.stopped, 1);
  assert.equal(bar(win), null);
});

test("closing the window stops the scripts of its tabs", async () => {
  let { win, app, c } = await three();
  let report = hang(app, c);
  await win.close();
  assert.equal(report.stopped, 1);
  assert.equal(app.observers.filter(o => o.topic === "process-hang-report").length, 0);
});

test("the bar goes away when the hung process dies", async () => {
  let { win, app, c } = await three();
  hang(app, c);
  crash(win, c.browser);
  assert.equal(bar(win), null);
  assert.equal(win.$("crashpage").hidden, false);
});

/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// The way of a permission request: from the page, through the Allow / Block bar, back
// to the page. permissions.test.mjs covers what is decided and stored.
// Run with: node coldfox/tests/run.mjs

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { Document } from "./lib/fake-dom.mjs";

const ALLOW = 1, DENY = 2;
const stored = new Map();
const notified = [];
const devicesAllowed = [];
globalThis.Components = { ID: x => x };
globalThis.Cc = { "@mozilla.org/array;1": { createInstance: () => ({ appendElement: d => devicesAllowed.push(d) }) } };
globalThis.Ci = { nsIArray: {}, nsIContentPermissionType: {}, nsIMutableArray: {}, nsIMediaDevice: {}, nsIPermissionDelegateHandler: {} };
globalThis.JSProcessActorChild = class {};
globalThis.JSWindowActorChild = class {};
globalThis.Services = {
  obs: { notifyObservers: (subject, topic, data) => notified.push([topic.split(":").pop(), data]) },
  perms: {
    ALLOW_ACTION: ALLOW,
    DENY_ACTION: DENY,
    testExactPermissionFromPrincipal: (p, k) => stored.get(p.origin + " " + k) || 0,
    addFromPrincipal: (p, k, action) => stored.set(p.origin + " " + k, action),
  },
};
const { ColdFoxPermissions } = await import("../components/Permissions.sys.mjs");
const { ColdFoxPermissionsChild } = await import("../components/PermissionsChild.sys.mjs");

const principal = url => ({ isContentPrincipal: true, origin: url, originNoSuffix: url, schemeIs: s => url.startsWith(s + ":") });
const site = principal("https://site.example");
const settle = async () => {
  for (let i = 0; i < 5; i++) {
    await new Promise(resolve => setImmediate(resolve));
  }
};

// A window with the bar and some tabs; the first one is on screen.
function window_(tabCount = 1) {
  stored.clear();
  let document = new Document();
  let timers = [];
  let context = vm.createContext({
    document,
    ChromeUtils: { importESModule: () => ({ ColdFoxPermissions: { init() {} } }) },
    ColdFoxFullscreen: { leave() {} },
    setTimeout: fn => timers.push(fn),
    clearTimeout() {},
    selected: null,
  });
  vm.runInContext(fs.readFileSync(new URL("../content/permissions.js", import.meta.url), "utf8"), context);
  let bar = context.ColdFoxPermissionBar;
  bar.init();
  let tabs = Array.from({ length: tabCount }, () => {
    let browser = {
      isConnected: true,
      browsingContext: { currentWindowGlobal: {} },
      ownerDocument: { defaultView: context },
    };
    return { browser };
  });
  context.selected = tabs[0];
  let node = document.getElementById("permbar");
  node.hidden = true; // as in main.xhtml
  let part = name => node.querySelector(name);
  return {
    bar,
    tabs,
    node,
    part,
    text: () => (node.hidden ? "" : part(".perm-origin").textContent + part(".perm-what").textContent),
    // the delay after which Allow works
    arm: () => timers.splice(0).forEach(fn => fn()),
    select: i => {
      context.selected = tabs[i];
      bar.update();
    },
    press: name => part(name).click(),
  };
}

const ask = (win, tab, keys = ["geo"], extra = {}) =>
  ColdFoxPermissions.decide(win.tabs[tab].browser, { keys, requester: site, owner: site, unsafeDelegation: false, ...extra });

test("the bar says who wants what, and Allow only works after a moment", async () => {
  let win = window_();
  let answer = ask(win, 0, ["camera", "microphone"]);
  assert.equal(win.text(), "https://site.example wants to use your camera and microphone.");
  assert.equal(win.part(".perm-allow").disabled, true);
  win.arm();
  assert.equal(win.part(".perm-allow").disabled, false);
  win.press(".perm-allow");
  assert.equal(await answer, true);
  assert.equal(win.node.hidden, true);
  assert.equal(stored.size, 0);
});

test("a ticked box is remembered for every permission asked", async () => {
  let win = window_();
  let answer = ask(win, 0, ["camera", "microphone"]);
  win.part("input").checked = true;
  win.press(".perm-block");
  assert.equal(await answer, false);
  assert.deepEqual([...stored], [["https://site.example camera", DENY], ["https://site.example microphone", DENY]]);
});

test("the box is not ticked for the next question", async () => {
  let win = window_();
  ask(win, 0);
  win.part("input").checked = true;
  win.press(".perm-block");
  await settle();
  stored.clear();
  ask(win, 0, ["camera"]);
  assert.equal(win.part("input").checked, false);
});

test("a question shows on its own tab only", async () => {
  let win = window_(2);
  let answer = ask(win, 1);
  assert.equal(win.node.hidden, true);
  win.select(1);
  assert.equal(win.node.hidden, false);
  win.select(0);
  assert.equal(win.node.hidden, true);
  assert.equal(win.bar.asks(win.tabs[1].browser), true);
  win.select(1);
  win.press(".perm-block");
  assert.equal(await answer, false);
});

test("the question dies with its page or its tab", async () => {
  for (let leave of [b => (b.browsingContext = { currentWindowGlobal: {} }), b => (b.isConnected = false)]) {
    let win = window_();
    let answer = ask(win, 0);
    leave(win.tabs[0].browser);
    win.bar.update();
    assert.equal(await answer, false);
    assert.equal(win.node.hidden, true);
    assert.equal(stored.size, 0);
  }
});

test("a click that lands after the page has gone answers nothing", async () => {
  let win = window_();
  let answer = ask(win, 0);
  win.part("input").checked = true;
  win.tabs[0].browser.browsingContext = { currentWindowGlobal: {} };
  win.press(".perm-allow");
  assert.equal(await answer, false);
  assert.equal(stored.size, 0);
});

test("the same question asked many times is answered once, another one stays", async () => {
  let win = window_();
  let first = [ask(win, 0), ask(win, 0), ask(win, 0)];
  let other = ask(win, 0, ["camera"]);
  win.press(".perm-block");
  assert.deepEqual(await Promise.all(first), [false, false, false]);
  assert.match(win.text(), /use your camera/);
  win.press(".perm-block");
  assert.equal(await other, false);
  assert.equal(win.node.hidden, true);
});

test("a frame's question names the page that gets the permission too", async () => {
  let win = window_();
  ask(win, 0, ["geo"], { requester: principal("https://frame.example"), unsafeDelegation: true });
  assert.equal(win.text(), "https://frame.example wants to know your location.");
  assert.equal(win.part(".perm-note").hidden, false);
  assert.match(win.part(".perm-note").textContent, /frame inside https:\/\/site\.example/);
  assert.equal(win.part(".perm-remember").hidden, true);
});

// The engine's request for location or notifications.
function request(types, element) {
  let log = [];
  return {
    log,
    element,
    principal: site,
    types: {
      QueryInterface() {
        return this;
      },
      length: types.length,
      queryElementAt: i => ({ type: types[i] }),
    },
    getDelegatePrincipal: () => site,
    isRequestDelegatedToUnsafeThirdParty: false,
    allow: () => log.push("allow"),
    cancel: () => log.push("cancel"),
  };
}

test("location and notifications are answered to the engine", async () => {
  let win = window_();
  let location = request(["geolocation"], win.tabs[0].browser);
  ColdFoxPermissions.prompt(location);
  assert.match(win.text(), /location/);
  win.press(".perm-allow");
  await settle();
  assert.deepEqual(location.log, ["allow"]);

  let news = request(["desktop-notification"], win.tabs[0].browser);
  ColdFoxPermissions.prompt(news);
  assert.match(win.text(), /notifications/);
  win.press(".perm-block");
  await settle();
  assert.deepEqual(news.log, ["cancel"]);
});

test("any other request of the engine is refused without a question", async t => {
  t.mock.method(console, "error", () => {});
  let win = window_();
  let broken = request(["geolocation"], win.tabs[0].browser);
  broken.types = null;
  for (let r of [request(["midi-sysex"], win.tabs[0].browser), request(["geolocation", "desktop-notification"], win.tabs[0].browser), request([], null), broken]) {
    ColdFoxPermissions.prompt(r);
    await settle();
    assert.deepEqual(r.log, ["cancel"]);
  }
  assert.equal(win.node.hidden, true);
});

// The page's side of a camera or microphone request. parent answers like the chrome side.
async function media({ sources, type = "getusermedia", allow = true }) {
  notified.length = 0;
  devicesAllowed.length = 0;
  let asked = [];
  let child = new ColdFoxPermissionsChild();
  child.sendQuery = async (name, data) => (asked.push(data.types), allow);
  let devices = sources.map(s => ({
    mediaSource: s,
    type: s === "microphone" || s === "audioCapture" ? "audioinput" : "videoinput",
    QueryInterface() {
      return this;
    },
  }));
  let win = { document: { permDelegateHandler: { QueryInterface: () => ({ maybeUnsafePermissionDelegate: () => false }) } } };
  await child.askForMedia({ callID: "call-1", type, devices }, win);
  return { asked, answer: notified.map(n => n[0]), granted: devicesAllowed.map(d => d.mediaSource) };
}

test("a page gets the first camera and microphone only when they are allowed", async () => {
  assert.deepEqual(await media({ sources: ["camera", "camera", "microphone"] }),
    { asked: [["camera", "microphone"]], answer: ["allow"], granted: ["camera", "microphone"] });
  assert.deepEqual(await media({ sources: ["microphone"], allow: false }),
    { asked: [["microphone"]], answer: ["deny"], granted: [] });
});

test("screen sharing, system sound and speaker choice are refused without a question", async () => {
  for (let request of [{ sources: ["screen"] }, { sources: ["window", "microphone"] }, { sources: ["audioCapture"] },
    { sources: ["camera"], type: "selectaudiooutput" }, { sources: [] }]) {
    assert.deepEqual(await media(request), { asked: [], answer: ["deny"], granted: [] }, JSON.stringify(request));
  }
});

test("a page given the camera is known until it is gone", async () => {
  let win = window_();
  let browser = win.tabs[0].browser;
  let frame = { documentPrincipal: site, browsingContext: { top: { currentWindowGlobal: { documentPrincipal: site } } } };
  assert.equal(await ColdFoxPermissions.requestMedia(frame, browser, { types: ["screen"] }), false);
  assert.equal(await ColdFoxPermissions.requestMedia(frame, browser, { types: ["camera", "screen"] }), false);
  let answer = ColdFoxPermissions.requestMedia(frame, browser, { types: ["camera"], unsafeDelegation: false });
  assert.equal(ColdFoxPermissions.isCapturing(browser), false);
  win.press(".perm-allow");
  assert.equal(await answer, true);
  assert.equal(ColdFoxPermissions.isCapturing(browser), true);
  browser.browsingContext = { currentWindowGlobal: {} };
  assert.equal(ColdFoxPermissions.isCapturing(browser), false);
});

test("Settings lists remembered answers of web pages and files, by site", () => {
  let entry = (origin, type) => ({ type, principal: { origin, schemeIs: s => origin.startsWith(s + ":") } });
  Services.perms.all = [
    entry("https://b.example", "geo"),
    entry("https://a.example", "microphone"),
    entry("https://a.example", "camera"),
    entry("https://a.example", "cookie"),
    entry("moz-extension://x", "geo"),
  ];
  assert.deepEqual(ColdFoxPermissions.list().map(p => p.principal.origin + " " + p.type),
    ["https://a.example camera", "https://a.example microphone", "https://b.example geo"]);
});

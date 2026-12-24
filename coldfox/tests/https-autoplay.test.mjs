/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// HTTPS-Only mode and the autoplay choice per site. Run with: node --test coldfox/tests/

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const read = name => fs.readFileSync(new URL("../content/" + name, import.meta.url), "utf8");

const PERMS = { ALLOW_ACTION: 1, DENY_ACTION: 2 };
const uri = spec => ({ spec, schemeIs: s => spec.startsWith(s + ":") });

function load(prefs = {}) {
  const perms = new Map();
  const timers = [];
  const shown = [];
  const ctx = vm.createContext({
    URLSearchParams,
    window: { addEventListener() {} },
    Components: { isSuccessCode: status => status === 0 },
    Ci: {
      nsIContentPolicy: { TYPE_DOCUMENT: 6 },
      nsILoadInfo: { HTTPS_ONLY_UNINITIALIZED: 1, HTTPS_ONLY_UPGRADED_LISTENER_REGISTERED: 4, HTTPS_ONLY_EXEMPT: 8 },
    },
    Services: {
      prefs: {
        getBoolPref: (name, def) => (name in prefs ? prefs[name] : def),
        getIntPref: (name, def) => (name in prefs ? prefs[name] : def),
      },
      perms: {
        ...PERMS,
        addFromPrincipal: (p, type, action) => perms.set(p.origin + " " + type, action),
        removeFromPrincipal: (p, type) => perms.delete(p.origin + " " + type),
        testExactPermissionFromPrincipal: (p, type) => perms.get(p.origin + " " + type) || 0,
      },
    },
    tabs: [],
    refresh() {},
    setTimeout: fn => timers.push(fn),
    showStartPage: tab => shown.push(tab),
  });
  const security = vm.runInContext(read("security.js") + "\nColdFoxSecurity;", ctx);
  return { security, perms, tabs: ctx.tabs, shown, runTimers: () => timers.splice(0).forEach(f => f()) };
}

function page(url, { doc = url, principal } = {}) {
  return {
    url,
    browser: {
      currentURI: uri(url),
      documentURI: uri(doc),
      contentPrincipal: principal ?? { origin: new URL(url).origin, isContentPrincipal: true },
      browsingContext: { id: 7 },
      webProgress: { isLoadingDocument: false },
      canGoForward: false,
    },
  };
}

// A secure connection that failed: asked for as `asked`, tried as `tried`.
const failed = (asked, tried, httpsOnlyStatus = asked.startsWith("http:") ? 4 : 1) => ({
  loadInfo: { externalContentPolicyType: 6, browsingContextID: 7, httpsOnlyStatus },
  status: 0x805a2fe7,
  URI: uri(tried),
  originalURI: uri(asked),
  securityInfo: {},
});

test("HTTPS-Only leaves an upgraded address to the engine's warning page", () => {
  const { security, tabs } = load({ "dom.security.https_only_mode": true });
  const t = page("https://old.example/");
  t.tlsError = { url: t.url };
  tabs.push(t);
  security.pageArrived(failed("http://old.example/", "https://old.example/"));
  assert.equal(t.tlsError, null);
  assert.equal(security.problem(t), null);
});

test("an address asked for as https has no way past, HTTPS-Only or not", () => {
  for (const on of [true, false]) {
    const { security, tabs } = load({ "dom.security.https_only_mode": on });
    const t = page("https://bad.example/");
    tabs.push(t);
    security.pageArrived(failed("https://bad.example/", "https://bad.example/"));
    assert.equal(security.problem(t).title, "Secure connection failed");
  }
});

test("an http address the engine did not upgrade still says why the secure one failed", () => {
  // 1: your own network is never upgraded; 8: a site allowed over plain http
  for (const status of [1, 8]) {
    const { security, tabs } = load({ "dom.security.https_only_mode": true });
    const t = page("https://bad.example/");
    tabs.push(t);
    security.pageArrived(failed("http://router.example/", "https://bad.example/", status));
    assert.equal(security.problem(t)?.title, "Secure connection failed");
  }
});

test("Go Back from the warning with nothing before it shows the start page", () => {
  const { security, tabs, shown, runTimers } = load();
  const t = page("https://old.example/", { doc: "about:httpsonlyerror?e=nssFailure2" });
  tabs.push(t);
  security.locationChanged(t, t.url);
  t.browser.currentURI = uri("about:blank");
  t.browser.documentURI = uri("about:blank");
  t.url = "about:blank"; // as onLocationChange leaves it
  security.locationChanged(t, "about:blank");
  runTimers();
  assert.deepEqual(shown, [t]);
});

test("continuing to the http page, or a blank page from elsewhere, stays where it is", () => {
  const { security, tabs, shown, runTimers } = load();
  const t = page("https://old.example/", { doc: "about:httpsonlyerror?e=nssFailure2" });
  tabs.push(t);
  security.locationChanged(t, t.url);
  t.browser.currentURI = uri("http://old.example/");
  t.browser.documentURI = uri("http://old.example/");
  security.locationChanged(t, "http://old.example/");
  t.browser.currentURI = uri("about:blank");
  t.url = "about:blank";
  security.locationChanged(t, "about:blank");
  runTimers();
  assert.deepEqual(shown, []);
});

test("autoplay is allowed for one site and taken back", () => {
  const { security } = load();
  const t = page("https://video.example/watch");
  assert.equal(security.autoplay(t).allowed, false);
  security.setAutoplay(security.autoplay(t).principal, true);
  assert.equal(security.autoplay(t).allowed, true);
  assert.equal(security.autoplay(page("https://other.example/")).allowed, false);
  security.setAutoplay(security.autoplay(t).principal, false);
  assert.equal(security.autoplay(t).allowed, false);
});

test("no autoplay choice where there is nothing to choose", () => {
  assert.equal(load({ "media.autoplay.default": 0 }).security.autoplay(page("https://a.example/")), null);
  const { security } = load();
  assert.equal(security.autoplay({ home: true, browser: null }), null);
  assert.equal(security.autoplay(page("about:reader?url=x", { principal: { isContentPrincipal: true } })), null);
  assert.equal(security.autoplay(page("https://a.example/", { principal: { isContentPrincipal: false } })), null);
  assert.equal(security.autoplay(page("https://a.example/", { doc: "about:neterror?e=netTimeout" })), null);
});

test("a typed domain is left to HTTPS-Only to upgrade when that is on", async () => {
  const source = read("main.js");
  const from = source.indexOf("const LOCAL_ADDRESS");
  const to = source.indexOf("// An address as it is shown and remembered");
  for (const [on, scheme] of [[false, "https://"], [true, "http://"]]) {
    const ctx = vm.createContext({ Services: { prefs: { getBoolPref: () => on }, eTLD: {} } });
    const resolve = vm.runInContext(source.slice(from, to) + "\nresolveInput;", ctx);
    assert.equal(await resolve("old.example/page"), scheme + "old.example/page");
    assert.equal(await resolve("https://old.example/"), "https://old.example/");
  }
});

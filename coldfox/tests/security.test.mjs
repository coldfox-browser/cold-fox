/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// What the padlock says about an address. Run with: node --test coldfox/tests/

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const source = fs.readFileSync(new URL("../content/security.js", import.meta.url), "utf8");
const W = { STATE_IS_BROKEN: 1, STATE_IS_SECURE: 2, STATE_IS_INSECURE: 4, STATE_CERT_USER_OVERRIDDEN: 0x20000 };
const ctx = vm.createContext({ Ci: { nsIWebProgressListener: W }, window: { addEventListener() {} }, URLSearchParams });
const reader = fs.readFileSync(new URL("../content/reader.js", import.meta.url), "utf8");
const security = vm.runInContext(reader + source + "\nColdFoxSecurity;", ctx);

function tab(url, { shown = url, doc = shown, state = 0, tlsError } = {}) {
  const browser = {
    currentURI: { spec: shown, schemeIs: s => shown.startsWith(s + ":") },
    documentURI: { spec: doc },
    securityUI: { state },
  };
  return { url, browser, tlsError };
}
const level = t => security.level(t)?.level ?? null;

test("https that the engine calls secure gets the padlock", () => {
  assert.equal(level(tab("https://a.example/", { state: W.STATE_IS_SECURE })), "secure");
});

test("plain http and mixed pages are not secure", () => {
  assert.equal(level(tab("http://a.example/", { state: W.STATE_IS_INSECURE })), "insecure");
  assert.equal(level(tab("https://a.example/", { state: W.STATE_IS_BROKEN })), "insecure");
});

test("a certificate accepted by hand is still a certificate problem", () => {
  assert.equal(level(tab("https://a.example/", { state: W.STATE_IS_SECURE | W.STATE_CERT_USER_OVERRIDDEN })), "danger");
});

test("no padlock while the address shown is not the page that is there", () => {
  assert.equal(level(tab("https://new.example/", { shown: "https://old.example/", state: W.STATE_IS_SECURE })), null);
});

test("a refused certificate wins over the good page still underneath", () => {
  const info = { errorCodeString: "SEC_ERROR_EXPIRED_CERTIFICATE" };
  const t = tab("https://bad.example/", { shown: "https://good.example/", state: W.STATE_IS_SECURE, tlsError: { url: "https://bad.example/", info } });
  assert.equal(level(t), "danger");
  assert.match(security.problem(t).text, /expired/);
});

test("the error is forgotten once the tab shows another address", () => {
  const info = { errorCodeString: "SEC_ERROR_UNKNOWN_ISSUER" };
  const t = tab("https://good.example/", { state: W.STATE_IS_SECURE, tlsError: { url: "https://bad.example/", info } });
  assert.equal(security.problem(t), null);
  assert.equal(level(t), "secure");
});

test("a network error gets an explanation and no padlock", () => {
  const t = tab("https://gone.example/", { doc: "about:neterror?e=dnsNotFound&u=https%3A//gone.example/" });
  assert.equal(security.problem(t).code, "dnsNotFound");
  assert.equal(level(t), null);
});

test("the start page and Settings have no padlock", () => {
  assert.equal(level({ url: "chrome://coldfox-newtab/content/newtab.html", home: true, browser: null }), null);
  assert.equal(level({ url: "coldfox://settings", prefs: true, browser: null }), null);
});

const readerUrl = url => "about:reader?url=" + encodeURIComponent(url);

test("reader view of an article that came over http is still not secure", () => {
  assert.equal(level(tab(readerUrl("http://a.example/story"))), "insecure");
});

test("reader view keeps the mark of the https page the article was taken from", () => {
  const t = tab(readerUrl("https://a.example/story"));
  assert.equal(level(t), null, "brought back later: nothing is known");
  t.browser.coldfoxReaderFrom = { url: "https://a.example/story", level: { level: "secure", label: "" } };
  assert.equal(level(t), "secure");
  t.browser.coldfoxReaderFrom.level = { level: "insecure", label: "Not fully secure" };
  assert.equal(level(t), "insecure");
  t.browser.coldfoxReaderFrom.url = "https://other.example/";
  assert.equal(level(t), null, "another article's mark does not count");
});

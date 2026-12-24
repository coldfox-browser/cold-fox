/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// What the address bar opens and what it searches for. Run with: node --test coldfox/tests/

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const main = fs.readFileSync(new URL("../content/main.js", import.meta.url), "utf8").replace(/\r\n/g, "\n");
// The block under "address handling": the patterns and resolveInput.
const start = main.indexOf("// ---------- address handling ----------");
const source = main.slice(start, main.indexOf("// ---------- tabs ----------"));
// Stands in for the engine's public suffix list.
const ENDINGS = new Set(["com", "uk", "pl", "de", "jp", "рф", "中国"]);
const eTLD = {
  getKnownPublicSuffixFromHost: host => {
    let last = host.split(".").pop().toLowerCase();
    return ENDINGS.has(last) ? last : "";
  },
};
const ctx = vm.createContext({ Services: { eTLD }, SearchService: { init: async () => { throw new Error("off"); } } });
vm.runInContext(source, ctx);
const open = async text => ctx.resolveInput(text);
const searched = url => url.startsWith("https://duckduckgo.com/?q=");

test("addresses on this computer and the home network open over http", async () => {
  for (let text of ["localhost", "localhost:3000/app", "192.168.1.1", "127.0.0.1:8080/x?y=1", "10.0.0.5", "[::1]:8000", "router/"]) {
    assert.equal(await open(text), "http://" + text, text);
  }
});

test("domains open over https, in any alphabet", async () => {
  for (let text of ["example.com", "sub.example.co.uk:8443/a b".replace(" ", "%20"), "żółw.pl", "пример.рф", "xn--w-uga1v.pl"]) {
    assert.equal(await open(text), "https://" + text, text);
  }
});

test("full addresses are left as typed", async () => {
  for (let text of ["http://example.com", "about:config", "file:///C:/x.html", "data:text/plain,hi",
    "blob:https://example.com/6c1d0f0e-1111-2222-3333-444455556666", "blob:null/6c1d0f0e"]) {
    assert.equal(await open(text), text);
  }
});

test("everything else is a search, and nothing for empty text", async () => {
  for (let text of ["how to tie a tie", "3.14", "192.168.1", "999.1.1.1", "and/or", "fox", "e.g.", "what is example.com", "blob: the movie", "blob:"]) {
    assert.ok(searched(await open(text)), text + " -> " + (await open(text)));
  }
  assert.equal(await open("   "), null);
});

test("brackets that are no IPv6 address, and abbreviations without a space, are searches", async () => {
  for (let text of ["[1]", "[dead]", "[.]", "[1:2]", "ul.Długa", "św.Jan", "dr.Żak"]) {
    assert.ok(searched(await open(text)), text + " -> " + (await open(text)));
  }
  for (let text of ["[fe80::1]/x", "[::ffff:127.0.0.1]"]) {
    assert.equal(await open(text), "http://" + text, text);
  }
  for (let text of ["Żółw.PL/a", "łódź.pl:8080", "bücher.de"]) {
    assert.equal(await open(text), "https://" + text, text);
  }
});

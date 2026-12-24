import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import vm from "node:vm";

const read = path => fs.readFileSync(new URL("../" + path, import.meta.url), "utf8");

// The parent actor with the engine around it stubbed: what it loads and with whose rights.
function parent(address, principal = address) {
  const loads = [];
  const events = [];
  const browser = {
    loadURI: (uri, options) => loads.push({ spec: uri, principal: options.triggeringPrincipal }),
    goBack: () => loads.push({ spec: "back" }),
    dispatchEvent: e => events.push(e.type),
    documentGlobal: { CustomEvent: class { constructor(type) { this.type = type; } } },
    browsingContext: {
      sessionHistory: { index: 0 },
      currentWindowGlobal: { documentURI: { spec: address }, documentPrincipal: { originAttributes: {} } },
    },
  };
  const original = url => new URLSearchParams(url.slice(url.indexOf("?") + 1)).get("url");
  const ctx = vm.createContext({
    JSWindowActorParent: class {},
    ChromeUtils: { defineESModuleGetters: lazy => (lazy.ReaderMode = { getOriginalUrl: original }) },
    Services: {
      io: { newURI: spec => spec },
      scriptSecurityManager: { createContentPrincipal: uri => "content of " + uri, getSystemPrincipal: () => "system" },
    },
    Ci: { nsIWebNavigation: { LOAD_FLAGS_DISALLOW_INHERIT_PRINCIPAL: 1 } },
  });
  vm.runInContext(read("components/ColdFoxReaderParent.sys.mjs").replace("export class", "globalThis.Actor = class"), ctx);
  const actor = new ctx.Actor();
  actor.browsingContext = { top: { embedderElement: browser }, parent: null };
  actor.manager = { documentURI: { spec: address }, documentPrincipal: { spec: principal } };
  return { send: (name, data) => actor.receiveMessage({ name, data }), loads, events };
}

const readerOf = url => "about:reader?url=" + encodeURIComponent(url);

test("closing the reader loads the page with the page's rights, never the browser's", () => {
  const p = parent(readerOf("https://example.com/a"));
  p.send("leave");
  assert.deepEqual(p.loads, [{ spec: "https://example.com/a", principal: "content of https://example.com/a" }]);
});

test("a reader address cannot send the tab to browser or script addresses", () => {
  for (const url of ["chrome://coldfox/content/main.xhtml", "javascript:alert(1)", "about:config", "data:text/html,x"]) {
    const p = parent(readerOf(url));
    p.send("leave");
    assert.deepEqual(p.loads, [], url);
  }
});

test("an ordinary page cannot ask to leave reader view or for a waiting article", () => {
  const p = parent("https://example.com/a");
  p.send("leave");
  assert.equal(p.send("Reader:GetCachedArticle", { url: "https://example.com/a" }), null);
  assert.deepEqual(p.loads, []);
  p.send("readable");
  assert.deepEqual(p.events, ["coldfox-readable"]);
});

test("the address bar and bookmarks use the article's own address", () => {
  const ctx = vm.createContext({ URLSearchParams });
  vm.runInContext(read("content/reader.js") + "\nglobalThis.reader = ColdFoxReader;", ctx);
  assert.equal(ctx.reader.pageUrl(readerOf("https://example.com/a?b=1&c=2#d")), "https://example.com/a?b=1&c=2#d");
  assert.equal(ctx.reader.pageUrl("https://example.com/?url=x"), "https://example.com/?url=x");
  assert.equal(ctx.reader.pageUrl(undefined), undefined);
});

test("a page that only calls itself a reader page cannot send the tab anywhere", () => {
  for (let target of ["https://bank.example/pay", "file:///C:/Windows/win.ini"]) {
    for (let own of ["https://evil.example/", readerOf("https://evil.example/a")]) {
      const p = parent(readerOf(target), own);
      p.send("leave");
      assert.equal(p.send("Reader:GetCachedArticle", { url: target }), null);
      assert.deepEqual(p.loads, [], target + " from " + own);
    }
  }
});

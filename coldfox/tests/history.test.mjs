/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// The history panel (content/history.js) on the real store: days, search, keys,
// opening and deleting. Run with: node --test "coldfox/tests/*.test.mjs"
// The Gecko objects and the window around the panel are stand-ins.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { Document, Target } from "./lib/fake-dom.mjs";

let files, held, SafeFile;
const free = path => {
  if (held.has(path)) {
    throw new Error("NotReadableError: " + path);
  }
};
globalThis.ChromeUtils = {
  importESModule: () => ({ SafeFile, setTimeout, clearTimeout, AsyncShutdown: { profileBeforeChange: { addBlocker() {} } } }),
};
globalThis.PathUtils = { profileDir: "profile", join: (...parts) => parts.join("/"), filename: path => path.split("/").pop() };
globalThis.Services = { wm: { getMostRecentWindow: () => null } };
globalThis.IOUtils = {
  exists: async path => files.has(path),
  read: async path => {
    free(path);
    return new TextEncoder().encode(files.get(path));
  },
  writeJSON: async (path, value) => {
    free(path);
    files.set(path, JSON.stringify(value));
  },
  copy: async (from, to) => files.set(to, files.get(from)),
  getChildren: async dir => [...files.keys()].filter(k => k.startsWith(dir + "/")),
  remove: async path => files.delete(path),
};

const NOW = new Date(2026, 11, 24, 15, 0).getTime();
const HOUR = 3600000;
const DAY = 24 * HOUR;
const visit = (url, title, ago) => ({ url, title, time: NOW - ago });
const SEED = [
  visit("https://www.example.com/news", "News", HOUR / 2),
  visit("https://mail.example.com/inbox", "Inbox", 5 * HOUR),
  visit("https://notexample.com/", "Not it", 6 * HOUR),
  visit("https://docs.example.org/%C5%82", "Guide", DAY),
  visit("https://old.example.net/", "Old page", 40 * DAY),
];

let copies = 0;
async function makeStore(history, locked = []) {
  files = new Map([["profile/history.json", JSON.stringify(history)]]);
  held = new Set(locked);
  ({ SafeFile } = await import("../components/SafeFile.sys.mjs?history" + copies));
  let { ColdFoxStore } = await import("../components/Store.sys.mjs?history" + copies++);
  await ColdFoxStore.load();
  test.after(() => ColdFoxStore.flush());
  return ColdFoxStore;
}

// The panel of one window, open.
async function panel(history = SEED, { confirm = true } = {}) {
  let store = await makeStore(history);
  let document = new Document();
  let create = document.createElement.bind(document);
  // an element that takes the focus says so
  let focusable = node => {
    node.focus = () => (document.activeElement = node);
    return node;
  };
  document.createElement = tag => focusable(create(tag));
  let $ = id => {
    let known = document.byId.has(id);
    let node = document.getElementById(id);
    return known ? node : focusable(node);
  };
  let box = $("hist"), list = $("hist-list"), search = $("hist-search"), status = $("hist-status");
  box.append(search, status, list, $("hist-delete"), $("hist-close"));
  box.hidden = true;
  list.fromMarkup = false;
  let log = { loads: [], tabs: [], toasts: [], menu: null, asked: [], icons: [], closed: [], copied: [], engine: [] };
  // the engine's own history
  let engine = Object.fromEntries(["remove", "removeByFilter", "removeVisitsByFilter", "clear"]
    .map(name => [name, async what => log.engine.push([name, what])]));
  let context = vm.createContext({
    window: new Target(),
    document,
    ColdFoxStore: store,
    $,
    el: (tag, attrs = {}, ...kids) => {
      let e = document.createElement(tag);
      for (let [k, v] of Object.entries(attrs)) {
        if (k === "text") {
          e.textContent = v;
        } else {
          e.setAttribute(k, v);
        }
      }
      e.append(...kids);
      return e;
    },
    Date: class extends Date {
      constructor(...args) {
        super(...(args.length ? args : [NOW]));
      }
      static now() {
        return NOW;
      }
    },
    URL,
    Services: { prompt: { confirm: (win, title, text) => (log.asked.push(text), confirm) } },
    ChromeUtils: {
      importESModule: () => ({
        IconStore: { remove: async o => log.icons.push(...o), clear: async () => log.icons.push("all") },
        PlacesUtils: { history: engine },
      }),
    },
    ExtBridge: {
      forgetClosedWhere: match => log.closed.push(match),
      forgetClosed: () => log.closed.push(() => true),
    },
    ColdFoxA11y: { opened: (p, first) => first.focus(), closing() {} },
    leaveFullScreen() {},
    showToast: text => log.toasts.push(text),
    showMenu: items => (log.menu = items),
    copyText: text => log.copied.push(text),
    selected: { browser: { focus() {} } },
    wake() {},
    load: (tab, to) => log.loads.push(to),
    newTab: (url, select) => log.tabs.push([url, select]),
    console,
  });
  vm.runInContext(fs.readFileSync(new URL("../content/history.js", import.meta.url), "utf8"), context);
  context.initHistory();
  context.toggleHistory();
  let rows = () => list.querySelectorAll(".row");
  let titles = () => rows().map(r => r.querySelector(".t").textContent);
  let heads = () => list.querySelectorAll("h3").map(h => h.textContent);
  let row = title => rows().find(r => r.querySelector(".t").textContent === title);
  let type = text => {
    search.value = text;
    search.emit("input");
  };
  let key = (title, name, extra = {}) => list.emit("keydown", { key: name, target: row(title).querySelector(".t"), ...extra });
  let click = (target, extra = {}) => list.emit("click", { target, ...extra });
  let menu = label => log.menu.find(it => it.label === label);
  let focused = () => document.activeElement.textContent;
  let tabStops = () => list.querySelectorAll(".t").filter(t => t.getAttribute("tabindex") === "0").map(t => t.textContent);
  return { store, context, document, box, list, search, status, log, rows, titles, heads, row, type, key, click, menu, focused, tabStops, $ };
}

const onDisk = () => JSON.parse(files.get("profile/history.json")).map(h => h.title);

test("a page cannot fill the history with a huge title or address", async () => {
  const store = await makeStore(SEED);
  const before = store.history.length;
  store.recordVisit("https://huge.example/?" + "a".repeat(70000), "x");
  assert.equal(store.history.length, before);
  store.recordVisit("https://huge.example/", "T".repeat(3_000_000));
  assert.equal(store.history[0].title.length, 4096);
});

test("visits are listed newest first under their day", async () => {
  let p = await panel();
  assert.deepEqual(p.titles(), ["News", "Inbox", "Not it", "Guide", "Old page"]);
  assert.deepEqual(p.heads(), ["Today", "Yesterday", "Saturday, November 14"]);
  assert.equal(p.document.activeElement, p.search);
  assert.deepEqual(p.tabStops(), ["News"], "Tab reaches one row, the arrows do the rest");
  // every day is a list named by its heading
  for (let group of p.list.querySelectorAll(".hs-rows")) {
    assert.equal(group.getAttribute("role"), "list");
    let id = group.getAttribute("aria-labelledby");
    assert.equal(p.list.querySelectorAll("#" + id).length, 1);
  }
  assert.match(p.row("News").querySelector(".t").getAttribute("aria-description"), /^https:\/\/www\.example\.com\/news, /);
});

test("search needs every word, in the title or the address as it is read", async () => {
  let p = await panel();
  p.type("example inbox");
  assert.deepEqual(p.titles(), ["Inbox"]);
  assert.equal(p.status.textContent, "1 page found");
  p.type("ł guide");
  assert.deepEqual(p.titles(), ["Guide"]);
  p.type("zzz");
  assert.deepEqual(p.titles(), []);
  assert.equal(p.status.textContent, "No pages found");
  p.type("");
  assert.equal(p.rows().length, 5);
  assert.equal(p.status.textContent, "");
});

test("Esc clears the search first, then closes", async () => {
  let p = await panel();
  p.type("news");
  p.context.escapeHistory();
  assert.equal(p.search.value, "");
  assert.equal(p.rows().length, 5);
  assert.equal(p.box.hidden, false);
  p.context.escapeHistory();
  assert.equal(p.box.hidden, true);
});

test("the arrows walk the rows, across days", async () => {
  let p = await panel();
  p.search.emit("keydown", { key: "ArrowDown" });
  assert.equal(p.focused(), "News");
  p.key("News", "ArrowDown");
  p.key("Inbox", "End");
  assert.equal(p.focused(), "Old page");
  assert.deepEqual(p.tabStops(), ["Old page"]);
  p.key("Old page", "Home");
  assert.equal(p.focused(), "News");
  p.key("News", "ArrowUp");
  assert.equal(p.document.activeElement, p.search);
});

test("a click or Enter opens here; Ctrl, the middle button and the menu open a tab", async () => {
  let p = await panel();
  p.key("Inbox", "Enter", { ctrlKey: true });
  p.click(p.row("News").querySelector(".u"), { ctrlKey: true });
  p.list.emit("auxclick", { target: p.row("Guide").querySelector(".t"), button: 1 });
  assert.deepEqual(p.log.tabs, [
    ["https://mail.example.com/inbox", false],
    ["https://www.example.com/news", false],
    ["https://docs.example.org/%C5%82", false],
  ]);
  assert.equal(p.box.hidden, false, "the panel stays for more");
  p.list.emit("contextmenu", { target: p.row("News"), clientX: 5, clientY: 5 });
  p.menu("Open in new tab").action();
  p.menu("Copy address").action();
  assert.equal(p.log.tabs.length, 4);
  assert.deepEqual(p.log.copied, ["https://www.example.com/news"]);
  p.click(p.row("Inbox").querySelector(".t"));
  assert.deepEqual(p.log.loads, ["https://mail.example.com/inbox"]);
  assert.equal(p.box.hidden, true);
});

test("Enter in the search box opens the first result", async () => {
  let p = await panel();
  p.type("guide");
  p.search.emit("keydown", { key: "Enter" });
  assert.deepEqual(p.log.loads, ["https://docs.example.org/%C5%82"]);
});

test("Delete removes one visit, keeps the focus near and saves", async () => {
  let p = await panel();
  p.row("Inbox").querySelector(".t").focus();
  p.key("Inbox", "Delete");
  assert.deepEqual(p.titles(), ["News", "Not it", "Guide", "Old page"]);
  assert.equal(p.focused(), "Not it");
  assert.deepEqual(p.tabStops(), ["Not it"]);
  assert.equal(p.log.asked.length, 0, "one page is not asked about");
  await p.store.flush();
  assert.deepEqual(onDisk(), ["News", "Not it", "Guide", "Old page"]);
});

test("the x of a row removes it", async () => {
  let p = await panel();
  p.click(p.row("News").querySelector(".x"));
  assert.deepEqual(p.titles(), ["Inbox", "Not it", "Guide", "Old page"]);
  assert.deepEqual(p.log.loads, []);
});

test("a site goes with its parts, and nothing that only looks like it", async () => {
  let p = await panel();
  p.list.emit("contextmenu", { target: p.row("News"), clientX: 1, clientY: 1 });
  p.menu("Delete all from example.com").action();
  assert.match(p.log.asked[0], /2 pages of example\.com/);
  assert.deepEqual(p.titles(), ["Not it", "Guide", "Old page"]);
  // icons of sites with nothing left, and closed tabs of the site
  assert.deepEqual(p.log.icons.sort(), ["https://mail.example.com", "https://www.example.com"]);
  let forget = p.log.closed[0];
  assert.equal(forget({ url: "https://shop.example.com/never-in-history" }), true);
  assert.equal(forget({ url: "https://notexample.com/" }), false);
});

test("saying no deletes nothing", async () => {
  let p = await panel(SEED, { confirm: false });
  p.list.emit("contextmenu", { target: p.row("News"), clientX: 1, clientY: 1 });
  p.menu("Delete all from example.com").action();
  p.context.hsRangeMenu();
  p.menu("Today").action();
  p.menu("All history").action();
  assert.equal(p.log.asked.length, 3);
  assert.equal(p.rows().length, 5);
  assert.equal(p.log.closed.length, 0);
});

test("a stretch of time is deleted, and the menu says how much that is", async () => {
  let p = await panel();
  p.context.hsRangeMenu();
  let hints = Object.fromEntries(p.log.menu.filter(it => it.hint).map(it => [it.label, it.hint]));
  assert.deepEqual(hints, {
    "Last hour": "1 page",
    "Today": "3 pages",
    "Today and yesterday": "4 pages",
    "Last 7 days": "4 pages",
    "Last 4 weeks": "4 pages",
  });
  p.menu("Today").action();
  assert.match(p.log.asked[0], /Delete 3 pages visited today\? This cannot be undone\./);
  assert.deepEqual(p.titles(), ["Guide", "Old page"]);
  await p.store.flush();
  assert.deepEqual(onDisk(), ["Guide", "Old page"]);
});

test("the click that opens the Delete menu goes no further", async () => {
  let p = await panel();
  let stopped = false;
  p.$("hist-delete").emit("click", { stopPropagation: () => (stopped = true) });
  assert.ok(p.menu("Last hour"));
  assert.ok(stopped, "the document closes menus on a click outside them");
});

test("all history goes at once", async () => {
  let p = await panel();
  p.context.hsRangeMenu();
  p.menu("All history").action();
  assert.deepEqual(p.titles(), []);
  assert.equal(p.list.textContent, "Nothing here yet.");
  assert.deepEqual(p.log.icons, ["all"]);
  await p.store.flush();
  assert.deepEqual(onDisk(), []);
});

// The engine keeps a history of its own in the profile: deleting here must reach it.
test("what is deleted goes from the engine's history too", async () => {
  let p = await panel();
  p.key("Inbox", "Delete");
  assert.deepEqual(JSON.parse(JSON.stringify(p.log.engine)), [["remove", ["https://mail.example.com/inbox"]]]);
  p.log.engine.length = 0;
  p.list.emit("contextmenu", { target: p.row("News"), clientX: 1, clientY: 1 });
  p.menu("Delete all from example.com").action();
  assert.deepEqual(JSON.parse(JSON.stringify(p.log.engine.at(-1))), ["removeByFilter", { host: ".example.com" }]);
  p.log.engine.length = 0;
  p.context.hsRangeMenu();
  p.menu("Today").action();
  assert.deepEqual(p.log.engine.map(e => e[0]), ["remove", "removeVisitsByFilter"]);
  p.log.engine.length = 0;
  p.context.hsRangeMenu();
  p.menu("All history").action();
  assert.deepEqual(p.log.engine.map(e => e[0]), ["clear"]);
});

test("50,000 visits: only what is looked at is drawn", async () => {
  let many = Array.from({ length: 50000 }, (_, i) => visit("https://site" + (i % 500) + ".example/page/" + i, "Page " + i, i * 60000));
  let store = await makeStore(many);
  assert.equal(store.history.length, 50000);
  let p = await panel(many);
  assert.equal(p.rows().length, 100);
  p.key("Page 99", "ArrowDown");
  assert.equal(p.rows().length, 200);
  assert.equal(p.focused(), "Page 100");
  p.click(p.list.querySelector(".hs-more"));
  assert.equal(p.rows().length, 300);
  let start = performance.now();
  for (let text of ["p", "pa", "page 4999", "site499.", "nothing at all"]) {
    p.type(text);
  }
  assert.ok(performance.now() - start < 3000, "five searches");
  p.type("page 4999");
  assert.equal(p.status.textContent, "15 pages found"); // "page" and "4999", anywhere
  // a day that fills several chunks keeps one heading
  p.type("");
  p.click(p.list.querySelector(".hs-more"));
  assert.deepEqual(p.heads(), ["Today"]);
});

test("scrolling to the end draws more, but not from under a focused Show more", async () => {
  let many = Array.from({ length: 250 }, (_, i) => visit("https://a.example/" + i, "Page " + i, i * 60000));
  let p = await panel(many);
  Object.assign(p.list, { scrollTop: 900, clientHeight: 100, scrollHeight: 1000 });
  let more = p.list.querySelector(".hs-more");
  p.document.activeElement = more;
  p.list.emit("scroll");
  assert.equal(p.rows().length, 100);
  // pressing it draws the next rows and moves to the first of them
  p.click(more);
  assert.equal(p.rows().length, 200);
  assert.equal(p.focused(), "Page 100");
  p.list.emit("scroll");
  assert.equal(p.rows().length, 250);
  assert.equal(p.list.querySelector(".hs-more"), null);
});

test("deleting while the file cannot be read reaches what is in it", async t => {
  t.mock.method(console, "error", () => {});
  let store = await makeStore(SEED, ["profile/history.json"]);
  store.removeHistory(h => store.onSite(h.url, "example.com"));
  await store.flush().catch(() => {});
  held.clear();
  await store.flush();
  assert.deepEqual(onDisk(), ["Not it", "Guide", "Old page"]);
});

test("a long history is written less often than a short one", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] }); // before the store takes its timers
  let writes = [];
  let pages = Array.from({ length: 6000 }, (_, i) => visit("https://a.example/" + i, "P", i));
  for (let history of [SEED, pages]) {
    let store = await makeStore(history);
    let write = store._write;
    store._write = () => writes.push(history.length);
    store.recordVisit("https://b.example/", "B");
    t.mock.timers.tick(1500);
    t.mock.timers.tick(8500);
    store._write = write;
    store._timers.clear();
  }
  assert.deepEqual(writes, [SEED.length, 6000]);
  let store = await makeStore(pages);
  let write = store._write;
  store._write = () => writes.push("early");
  store.recordVisit("https://b.example/", "B");
  t.mock.timers.tick(9999);
  store._write = write;
  store._timers.clear();
  assert.equal(writes.length, 2, "not before ten seconds");
});

test("deleting removes the copies put aside of the file", async () => {
  let store = await makeStore(SEED);
  files.set("profile/history.json.broken-1", "the deleted page is in here");
  store.removeHistory(h => h.title === "News");
  await store.flush();
  assert.deepEqual([...files.keys()], ["profile/history.json"]);
});

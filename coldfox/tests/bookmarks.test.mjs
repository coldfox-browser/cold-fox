/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// The bookmarks panel (content/bookmarks.js) on the real store: what it lists, the
// star, the search of the address bar and dragging rows. store.test.mjs covers the
// files on disk. Run with: node coldfox/tests/run.mjs

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { Document, Target } from "./lib/fake-dom.mjs";

let files;
globalThis.ChromeUtils = {
  importESModule: () => ({ SafeFile, setTimeout, clearTimeout, AsyncShutdown: { profileBeforeChange: { addBlocker() {} } } }),
};
const { SafeFile } = await import("../components/SafeFile.sys.mjs");
globalThis.PathUtils = { profileDir: "profile", join: (...parts) => parts.join("/"), filename: path => path.split("/").pop() };
globalThis.Services = { wm: { getMostRecentWindow: () => null } };
globalThis.IOUtils = {
  exists: async path => files.has(path),
  read: async path => new TextEncoder().encode(files.get(path)),
  writeJSON: async (path, value) => files.set(path, JSON.stringify(value)),
  copy: async (from, to) => files.set(to, files.get(from)),
  getChildren: async () => [...files.keys()],
  remove: async path => files.delete(path),
};

const url = name => "https://" + name + ".example/";
const SEED = [["a", ""], ["b", ""], ["c", ""], ["w1", "Work"], ["w2", "Work"], ["p1", "Play"]]
  .map(([name, folder]) => ({ title: name.toUpperCase(), url: url(name), folder }));

let copies = 0;
async function store(bookmarks = SEED, history = []) {
  files = new Map([["profile/bookmarks.json", JSON.stringify(bookmarks)], ["profile/history.json", JSON.stringify(history)]]);
  let { ColdFoxStore } = await import("../components/Store.sys.mjs?panel" + copies++);
  await ColdFoxStore.load();
  // nothing is left to write when the test ends
  test.after(() => ColdFoxStore.flush());
  return ColdFoxStore;
}
const list = (s, folder) => s.bookmarks.filter(b => s.folderOf(b) === folder).map(b => b.url.slice(8, -9));

// The panel of one window, open, with every row 20 high.
async function panel(bookmarks) {
  let ColdFoxStore = await store(bookmarks);
  let document = new Document();
  let window = new Target();
  let log = { toasts: [], menu: null, loads: [] };
  let $ = id => document.getElementById(id);
  let box = $("bookmarks");
  let rows = $("bookmarks-list");
  box.append(rows);
  box.fromMarkup = rows.fromMarkup = false;
  box.dataset.kind = "bookmarks";
  box.rect = () => ({ left: 0, right: 300, top: 0, bottom: 1000 });
  let lines = () => rows.querySelectorAll(".row, .bm-hint, .bm-out");
  let at = top => ({ left: 0, right: 300, top, bottom: top + 20, height: 20 });
  // Where things are now: the lines from the top, a folder's group around its lines.
  let layOut = () => {
    lines().forEach((node, i) => (node.rect = () => at(i * 20)));
    for (let group of rows.querySelectorAll(".bm-group")) {
      let inside = group.querySelectorAll(".row, .bm-hint");
      group.rect = () => {
        let top = inside[0].getBoundingClientRect().top, bottom = inside.at(-1).getBoundingClientRect().bottom;
        return { left: 0, right: 300, top, bottom, height: bottom - top };
      };
    }
  };
  let context = vm.createContext({
    window,
    document,
    ColdFoxStore,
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
    setTimeout: fn => fn(),
    showToast: text => log.toasts.push(text),
    showMenu: items => (log.menu = items),
    selected: {},
    wake() {},
    load: (tab, to) => log.loads.push(to),
    renderStar() {},
  });
  vm.runInContext(fs.readFileSync(new URL("../content/bookmarks.js", import.meta.url), "utf8"), context);
  context.initBookmarks();
  context.renderBookmarks();
  let line = text => lines().find(n => n.querySelector(".t")?.textContent === text);
  let shown = () => lines().map(n => n.querySelector(".t")?.textContent ?? "(" + n.textContent + ")");
  // Drags the line `from` to the upper or lower half of the line `to`.
  let drag = (from, to, half = "upper") => {
    layOut();
    let node = line(from);
    let r = node.getBoundingClientRect();
    box.emit("mousedown", { target: node, button: 0, clientX: 10, clientY: r.top + 5 });
    window.emit("mousemove", { buttons: 1, clientX: 30, clientY: r.top + 5 });
    layOut();
    let target = typeof to === "number" ? null : to === "(out)" ? rows.querySelector(".bm-out") : line(to);
    let y = typeof to === "number" ? to : target.getBoundingClientRect().top + (half === "upper" ? 5 : 15);
    window.emit("mousemove", { buttons: 1, clientX: 30, clientY: y });
    layOut();
    window.emit("mouseup", { button: 0, clientX: 30, clientY: y });
  };
  return { ColdFoxStore, context, box, rows, line, shown, drag, log };
}

test("folders come first and are closed, then the bookmarks outside them", async () => {
  let p = await panel();
  assert.deepEqual(p.shown(), ["Work", "Play", "A", "B", "C"]);
  p.line("Work").click();
  assert.deepEqual(p.shown(), ["Work", "W1", "W2", "Play", "A", "B", "C"]);
});

test("a click opens the bookmark, its x removes it", async () => {
  let p = await panel();
  p.line("B").click();
  assert.deepEqual(p.log.loads, [url("b")]);
  assert.equal(p.box.hidden, true);
  p.line("B").emit("click", { target: p.line("B").querySelector(".x") });
  assert.deepEqual(list(p.ColdFoxStore, ""), ["a", "c"]);
});

test("rows are dragged before and after each other", async () => {
  let p = await panel();
  p.drag("C", "A");
  assert.deepEqual(list(p.ColdFoxStore, ""), ["c", "a", "b"]);
  p.drag("C", "B", "lower");
  assert.deepEqual(list(p.ColdFoxStore, ""), ["a", "b", "c"]);
  p.drag("A", "B", "lower");
  assert.deepEqual(list(p.ColdFoxStore, ""), ["b", "a", "c"]);
});

test("rows are dragged into a folder, within it and out again", async () => {
  let p = await panel();
  p.drag("A", "Work");
  assert.deepEqual(list(p.ColdFoxStore, "Work"), ["w1", "w2", "a"]);
  p.line("Work").click();
  p.drag("B", "W2");
  assert.deepEqual(list(p.ColdFoxStore, "Work"), ["w1", "b", "w2", "a"]);
  p.drag("A", "W1");
  assert.deepEqual(list(p.ColdFoxStore, "Work"), ["a", "w1", "b", "w2"]);
  p.drag("W1", "(out)");
  assert.deepEqual(list(p.ColdFoxStore, ""), ["c", "w1"]);
  assert.equal(p.rows.querySelector(".bm-out"), null, "the place to drop it is gone again");
});

test("folders are dragged before and after each other", async () => {
  let p = await panel();
  p.drag("Play", "Work");
  assert.deepEqual([...p.ColdFoxStore.folderNames()], ["Play", "Work"]);
  p.drag("Play", "Work", "lower");
  assert.deepEqual([...p.ColdFoxStore.folderNames()], ["Work", "Play"]);
});

test("a drop outside the panel changes nothing", async () => {
  let p = await panel();
  p.drag("A", 5000);
  assert.deepEqual(list(p.ColdFoxStore, ""), ["a", "b", "c"]);
});

test("a folder is made and renamed by typing, a taken name is refused", async () => {
  let p = await panel();
  let type = (name, key = "Enter") => {
    let input = p.rows.querySelector(".bm-name");
    input.value = name;
    input.emit("input");
    input.emit("keydown", { key });
  };
  p.context.editFolderName("");
  type("  Later  ");
  assert.deepEqual([...p.ColdFoxStore.folderNames()], ["Work", "Play", "Later"]);
  p.context.editFolderName("Later");
  type("Work");
  assert.deepEqual(p.log.toasts, ["A folder with that name already exists"]);
  p.context.editFolderName("Later");
  type("Soon", "Escape");
  assert.deepEqual([...p.ColdFoxStore.folderNames()], ["Work", "Play", "Later"]);
  p.context.editFolderName("Work");
  type("Job");
  assert.deepEqual(list(p.ColdFoxStore, "Job"), ["w1", "w2"]);
});

test("the folder menu moves folders, and deleting one keeps its bookmarks", async () => {
  let p = await panel();
  let pick = (row, label) => {
    p.line(row).emit("contextmenu", { clientX: 0, clientY: 0 });
    p.log.menu.find(i => i.label === label).action();
  };
  pick("Work", "Move down");
  assert.deepEqual([...p.ColdFoxStore.folderNames()], ["Play", "Work"]);
  pick("Work", "Move up");
  assert.deepEqual([...p.ColdFoxStore.folderNames()], ["Work", "Play"]);
  pick("Work", "Delete folder");
  assert.deepEqual(list(p.ColdFoxStore, ""), ["a", "b", "c", "w1", "w2"]);
});

test("the star adds a bookmark on top and takes it off again", async () => {
  let s = await store();
  assert.equal(s.toggleBookmark("", url("new")), true);
  assert.deepEqual(list(s, "").slice(0, 2), ["new", "a"]);
  assert.equal(s.bookmarks[0].title, url("new"), "a page without a title is named by its address");
  assert.equal(s.isBookmarked(url("new")), true);
  assert.equal(s.toggleBookmark("", url("new")), false);
  assert.equal(s.isBookmarked(url("new")), false);
  await s.flush();
  assert.equal(JSON.parse(files.get("profile/bookmarks.json")).length, SEED.length);
});

test("the address bar suggests bookmarks before history and each address once", async () => {
  let s = await store(SEED, [
    { url: url("a"), title: "A in history", time: 3 },
    { url: "https://other.example/", title: "Alpha", time: 2 },
  ]);
  assert.deepEqual(s.search(" A.ex ").map(x => x.kind + " " + x.title), ["bookmark A"]);
  assert.deepEqual(s.search("alpha").map(x => x.kind), ["history"]);
  assert.equal(s.search("example").length, 6, "no more than fit the list");
  assert.deepEqual(s.search("   "), []);
});

test("history keeps web pages, the last visit first, and not without end", async () => {
  let s = await store([], []);
  s.recordVisit(url("a"), "A");
  s.recordVisit(url("b"), "B");
  s.recordVisit(url("a"), "");
  for (let other of ["about:config", "file:///C:/x", "data:text/html,x", "chrome://x/y"]) {
    s.recordVisit(other, "no");
  }
  assert.deepEqual(s.history.map(h => h.title), ["A", "B"]);
  s.merge("history", Array.from({ length: 50500 }, (_, i) => ({ url: url("n" + i), title: "n", time: 1 })));
  assert.equal(s.history.length, 50000);
  assert.equal(s.history[0].title, "A", "the newest stay");
});

test("an import adds only what is not there yet", async () => {
  let s = await store();
  assert.equal(s.merge("bookmarks", [SEED[0], { url: url("n"), title: "N" }, { url: url("n"), title: "again" }, { title: "no address" }]), 1);
  assert.equal(s.bookmarks.length, SEED.length + 1);
});

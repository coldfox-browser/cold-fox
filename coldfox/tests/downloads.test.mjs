/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// The downloads button and panel (content/downloads.js) and the silent save step
// (components/DownloadDialog.sys.mjs). Run with: node coldfox/tests/run.mjs

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { Document, Target } from "./lib/fake-dom.mjs";

const source = fs.readFileSync(new URL("../content/downloads.js", import.meta.url), "utf8");

// The engine's list of downloads. As the real one, addView first tells the view about
// every download that is already there, and every view hears of each change.
class List {
  downloads = [];
  views = new Set();
  async addView(view) {
    this.views.add(view);
    this.downloads.forEach(d => view.onDownloadAdded(d));
  }
  removeView(view) {
    this.views.delete(view);
  }
  async add(d) {
    this.downloads.push(d);
    this.views.forEach(v => v.onDownloadAdded(d));
  }
  async remove(d) {
    this.downloads = this.downloads.filter(x => x !== d);
    this.views.forEach(v => v.onDownloadRemoved(d));
  }
  async removeFinished() {
    for (let d of this.downloads.filter(x => x.succeeded)) {
      await this.remove(d);
    }
  }
  change(d, state) {
    Object.assign(d, state);
    this.views.forEach(v => v.onDownloadChanged(d));
  }
}

const running = { stopped: false, succeeded: false, canceled: false, error: null };
const done = { stopped: true, succeeded: true };
const canceled = { stopped: true, succeeded: false, canceled: true };
const download = (state = running, name = "file.zip") => ({
  source: { url: "https://a.example/" + name },
  target: { path: "C:\\Downloads\\" + name },
  totalBytes: 0,
  currentBytes: 0,
  hasProgress: false,
  progress: 0,
  speed: 0,
  starts: 0,
  async start() {
    this.starts++;
  },
  finalized: false,
  async finalize(removePartialData) {
    this.finalized = removePartialData;
  },
  ...state,
});

// The lists the engine keeps, one for normal and one for private windows.
function engine() {
  return { PUBLIC: new List(), PRIVATE: new List(), windows: [] };
}

async function open(lists, { isPrivate = false } = {}) {
  let document = new Document();
  let window = new Target();
  let log = { toasts: [], sounds: [], created: [] };
  if (isPrivate) {
    lists.windows.push(window);
    window.addEventListener("unload", () => lists.windows.splice(lists.windows.indexOf(window), 1));
  }
  let Downloads = {
    PUBLIC: "PUBLIC",
    PRIVATE: "PRIVATE",
    getList: async kind => lists[kind],
    getPreferredDownloadsDirectory: async () => "C:\\Downloads",
    createDownload: async options => {
      log.created.push(options);
      return Object.assign(download({ stopped: true, succeeded: false }), { source: options.source, target: { path: options.target } });
    },
  };
  let FileUtils = { File: class { constructor(path) { this.path = path; } } };
  let DownloadPaths = {
    sanitize: name => name.replace(/[\\/:*?"<>|]/g, "_").slice(0, 100),
    createNiceUniqueFile: file => file,
  };
  let context = vm.createContext({
    window,
    document,
    URL,
    console,
    PRIVATE: isPrivate,
    PathUtils: { join: (...parts) => parts.join("\\"), filename: path => path.split("\\").pop() },
    Services: { wm: { getEnumerator: () => [...lists.windows] } },
    ChromeUtils: { importESModule: () => ({ Downloads, DownloadPaths, FileUtils, registerDownloadDialog() {} }) },
    $: id => document.getElementById(id),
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
    showToast: text => log.toasts.push(text),
    leaveFullScreen() {},
    sfx: name => log.sounds.push(name),
  });
  vm.runInContext(source, context);
  let downloads = vm.runInContext("ColdFoxDownloads", context);
  let $ = id => document.getElementById(id);
  // main.xhtml starts them hidden
  $("dlpanel").hidden = true;
  $("dl-btn").hidden = true;
  await downloads.init();
  let list = lists[isPrivate ? "PRIVATE" : "PUBLIC"];
  let rows = () => $("dlpanel").querySelectorAll(".dlrow");
  let buttons = row => row.querySelectorAll("button").map(b => b.textContent);
  let press = (row, label) => row.querySelectorAll("button").find(b => b.textContent === label).click();
  return { downloads, list, $, log, rows, buttons, press, window, document, context };
}

test("a new download shows the button and opens the panel", async () => {
  let win = await open(engine());
  assert.equal(win.$("dl-btn").hidden, true);
  await win.list.add(download());
  assert.equal(win.$("dl-btn").hidden, false);
  assert.equal(win.$("dlpanel").hidden, false);
  assert.equal(win.rows().length, 1);
});

test("the panel does not come back by itself once closed", async () => {
  let win = await open(engine());
  let d = download();
  await win.list.add(d);
  win.downloads.close();
  win.list.change(d, { currentBytes: 10 });
  assert.equal(win.$("dlpanel").hidden, true);
});

test("a finished download is announced once", async () => {
  let win = await open(engine());
  let d = download();
  await win.list.add(d);
  win.list.change(d, done);
  win.list.change(d, {});
  assert.deepEqual(win.log.toasts, ["Download finished: file.zip"]);
  assert.deepEqual(win.log.sounds, ["bookmark"]);
});

test("a new window lists old downloads without opening the panel over the page", async () => {
  let lists = engine();
  lists.PUBLIC.downloads.push(download(canceled, "old.zip"), download(done, "kept.zip"));
  let win = await open(lists);
  assert.equal(win.$("dlpanel").hidden, true);
  assert.equal(win.$("dl-btn").hidden, false);
  win.downloads.toggle();
  assert.equal(win.rows().length, 2);
  // and a file that is checked again later is not "finished" a second time
  win.list.change(win.list.downloads[1], {});
  assert.deepEqual(win.log.toasts, []);
});

test("a window opened while a file is on its way shows the panel", async () => {
  let lists = engine();
  lists.PUBLIC.downloads.push(download());
  let win = await open(lists);
  assert.equal(win.$("dlpanel").hidden, false);
});

test("the button adds up the progress of running downloads", async () => {
  let win = await open(engine());
  let a = download({ ...running, hasProgress: true, progress: 20 });
  let b = download({ ...running, hasProgress: true, progress: 60 });
  await win.list.add(a);
  await win.list.add(b);
  assert.equal(win.$("dl-pct").textContent, "40%");
  assert.equal(win.$("dl-btn").title, "Downloading 2 files");
  win.list.change(b, { hasProgress: false });
  assert.equal(win.$("dl-pct").textContent, "", "no percent while one size is unknown");
  win.list.change(a, done);
  win.list.change(b, done);
  assert.equal(win.$("dl-btn").hasAttribute("active"), false);
});

test("each state has its words and its buttons", async () => {
  let win = await open(engine());
  let cases = [
    [{ ...running, totalBytes: 2097152, currentBytes: 1048576, speed: 2048 }, "1.0 MB of 2.0 MB \u00b7 2 KB/s", ["Cancel", "\u00d7"]],
    [{ ...done, totalBytes: 500 }, "Done \u00b7 500 B", ["Open", "Show", "\u00d7"]],
    [{ stopped: true, succeeded: false, error: {} }, "Failed", ["Retry", "\u00d7"]],
    [canceled, "Canceled", ["Retry", "\u00d7"]],
    [{ ...canceled, hasPartialData: true }, "Paused", ["Retry", "\u00d7"]],
  ];
  for (let [state] of cases) {
    await win.list.add(download(state));
  }
  win.downloads.render();
  // newest first
  let rows = win.rows().reverse();
  for (let [i, [, words, buttons]] of cases.entries()) {
    assert.equal(rows[i].querySelector(".dlstat").textContent, words);
    assert.deepEqual(win.buttons(rows[i]), buttons, words);
  }
});

test("removing the last download takes the button away", async () => {
  let win = await open(engine());
  await win.list.add(download(canceled));
  await win.list.add(download(done));
  win.downloads.open();
  await win.list.removeFinished();
  assert.equal(win.rows().length, 1);
  win.press(win.rows()[0], "\u00d7");
  assert.equal(win.$("dl-btn").hidden, true);
});

test("taking an unfinished download off the list removes what it had saved", async () => {
  for (let [state, removes] of [[{ ...canceled, hasPartialData: true }, true], [{ stopped: true, succeeded: false, error: {} }, true], [done, false], [running, false]]) {
    let win = await open(engine());
    let d = download(state);
    await win.list.add(d);
    win.downloads.open();
    win.press(win.rows()[0], "\u00d7");
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(win.list.downloads.length, 0);
    assert.equal(d.finalized, removes, JSON.stringify(state));
  }
});

test("a closed window is no longer told about downloads", async () => {
  let win = await open(engine());
  win.window.emit("unload");
  assert.equal(win.list.views.size, 0);
});

test("private windows have their own list, emptied when a new private session starts", async () => {
  let lists = engine();
  lists.PRIVATE.downloads.push(download(done, "secret.zip"));
  let normal = await open(lists);
  assert.equal(normal.$("dl-btn").hidden, true);
  let first = await open(lists, { isPrivate: true });
  assert.equal(first.list.downloads.length, 0);
  await first.list.add(download(done, "new.zip"));
  let second = await open(lists, { isPrivate: true });
  assert.equal(second.list.downloads.length, 1, "a second private window keeps the session's downloads");
  await first.downloads.saveUrl("https://a.example/x.png");
  assert.equal(first.log.created[0].source.isPrivate, true);
});

test("a saved link is named after the end of its address", async () => {
  let win = await open(engine());
  let name = async url => {
    await win.downloads.saveUrl(url);
    return win.log.created.at(-1).target.split("\\").pop();
  };
  assert.equal(await name("https://a.example/dir/My%20file.pdf?x=1/2#top"), "My file.pdf");
  assert.equal(await name("https://a.example/"), "download");
  assert.equal(await name("https://a.example/%"), "download", "an address that cannot be decoded");
  assert.equal(await name("https://a.example/a%2F..%2Fb"), "a_.._b");
});

test("a saved link starts and shows up in the panel", async () => {
  let win = await open(engine());
  await win.downloads.saveUrl("https://a.example/x.png");
  assert.equal(win.list.downloads[0].starts, 1);
  assert.equal(win.$("dlpanel").hidden, false);
});

test("a picture inside a page's address is saved under a name with its type", async () => {
  let win = await open(engine());
  let cases = [
    ["data:image/jpeg;base64,/9j/4AAQSkZJRg/ABf/9k=", "download.jpg"],
    ["data:image/png;base64,iVBOR/w0KGgo", "download.png"],
    ["data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'/>", "download.svg"],
    ["data:text/csv;charset=utf-8,a%2Cb%0A1/2", "download.csv"],
    ["data:,hello/world", "download.txt"],
    ["data:application/vnd.ms-excel;base64,AAAA", "download"],
  ];
  for (let [url, expected] of cases) {
    await win.downloads.saveUrl(url);
    assert.equal(win.log.created.at(-1).target, "C:\\Downloads\\" + expected, url);
  }
});

test("a file the engine asks about is saved to Downloads under a safe name", async () => {
  let dialog;
  globalThis.ChromeUtils = {
    // the dialog object itself is what QueryInterface has to give back
    generateQI: () => function () {
      return this;
    },
    defineESModuleGetters: (lazy, modules) => Object.assign(lazy, {
      Downloads: { getPreferredDownloadsDirectory: async () => "Downloads" },
      DownloadPaths: { sanitize: name => name.replace(/[\\/]/g, "_"), createNiceUniqueFile: file => file },
      FileUtils: { File: class { constructor(path) { this.path = path; } } },
    }),
  };
  globalThis.PathUtils = { join: (...parts) => parts.join("/") };
  globalThis.Ci = { nsIMIMEInfo: { saveToDisk: 1 } };
  let registered = 0;
  globalThis.Components = {
    ID: x => x,
    manager: { QueryInterface: () => ({ registerFactory: (cid, name, contract, factory) => (registered++, (dialog = factory.createInstance())) }) },
  };
  let { registerDownloadDialog } = await import("../components/DownloadDialog.sys.mjs");
  registerDownloadDialog();
  registerDownloadDialog();
  assert.equal(registered, 1);
  let ask = (name, ext) => new Promise(resolve => dialog.promptForSaveToFileAsync(
    { saveDestinationAvailable: file => resolve(file?.path ?? null) }, null, name, ext));
  let saved = [await ask("report.pdf", ".pdf"), await ask("report", ".pdf"), await ask("", ".pdf"), await ask("../x", "")];
  assert.deepEqual(saved, ["Downloads/report.pdf", "Downloads/report.pdf", "Downloads/download.pdf", "Downloads/.._x"]);
});

test("a download that finishes under the keyboard does not hand the focus to Open", async () => {
  let win = await open(engine());
  let d = download();
  await win.list.add(d);
  let focused = [];
  // as ColdFoxA11y.keepFocus does it: the button in the same place, here the first of the row
  win.context.ColdFoxA11y = {
    keepFocus: box => () => {
      let next = box.querySelector(".dlrow").querySelector("button");
      next.focus = () => {};
      win.document.activeElement = next;
      next.parentNode.children.at(-1).focus = () => focused.push(next.parentNode.children.at(-1).textContent);
    },
  };
  win.document.activeElement = win.rows()[0].querySelector("button");
  win.list.change(d, done);
  assert.deepEqual(focused, ["\u00d7"]);
});

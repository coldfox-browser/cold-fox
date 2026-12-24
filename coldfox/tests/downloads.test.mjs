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
    this.downloads.forEach(d => view.onDownloadAdded?.(d));
  }
  removeView(view) {
    this.views.delete(view);
  }
  async add(d) {
    this.downloads.push(d);
    this.views.forEach(v => v.onDownloadAdded?.(d));
  }
  async remove(d) {
    this.downloads = this.downloads.filter(x => x !== d);
    this.views.forEach(v => v.onDownloadRemoved?.(d));
  }
  async removeFinished() {
    for (let d of this.downloads.filter(x => x.succeeded)) {
      await this.remove(d);
    }
  }
  change(d, state) {
    Object.assign(d, state);
    this.views.forEach(v => v.onDownloadChanged?.(d));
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
    this.calls.push("finalize " + removePartialData);
  },
  async cancel() {
    this.calls.push("cancel");
    Object.assign(this, { stopped: true, canceled: true });
  },
  async removePartialData() {
    this.calls.push("removePartialData");
    this.hasPartialData = false;
  },
  async launch() {
    this.calls.push("launch");
  },
  async showContainingDirectory() {
    this.calls.push("show");
  },
  ...state,
  calls: [],
});
// one whose server can continue it: what was saved is kept and the source has an entity ID
const resumes = { hasPartialData: true, saver: { entityID: "e" } };

// The lists the engine keeps, one for normal and one for private windows.
function engine() {
  return { PUBLIC: new List(), PRIVATE: new List(), windows: [] };
}

async function open(lists, { isPrivate = false } = {}) {
  let document = new Document();
  let window = new Target();
  let log = { toasts: [], sounds: [], created: [] };
  window.document = document;
  window.type = isPrivate ? "coldfox:private" : "coldfox:main";
  window.close = () => {
    window.closed = true;
    lists.windows.splice(lists.windows.indexOf(window), 1);
    window.emit("unload");
  };
  lists.windows.push(window);
  window.addEventListener("unload", () => lists.windows.includes(window) && lists.windows.splice(lists.windows.indexOf(window), 1));
  let answers = []; // to the question asked before closing: 0 closes, 1 keeps downloading
  log.asked = [];
  let Downloads = {
    PUBLIC: "PUBLIC",
    PRIVATE: "PRIVATE",
    getList: async kind => lists[kind],
    getPreferredDownloadsDirectory: async () => "C:\\Downloads",
    createDownload: async options => {
      log.created.push(options);
      return Object.assign(download({ stopped: true, succeeded: false }), { source: options.source, target: options.target });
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
    Services: {
      wm: { getEnumerator: type => lists.windows.filter(w => w.type === type) },
      prompt: {
        confirmEx: (parent, title, text, flags, first, second) => {
          log.asked.push({ title, text, buttons: [first, second], flags });
          return answers.length ? answers.shift() : 1;
        },
      },
    },
    Ci: { nsIPromptService: { BUTTON_POS_0: 1, BUTTON_POS_1: 256, BUTTON_TITLE_IS_STRING: 127, BUTTON_POS_1_DEFAULT: 1 << 24 } },
    Cr: { NS_ERROR_ENTITY_CHANGED: 100, NS_ERROR_NOT_RESUMABLE: 101 },
    IOUtils: { exists: async path => !path.includes("gone") },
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
  return { lists, downloads, list, $, log, rows, buttons, press, window, document, context, answers };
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
    [{ ...running, totalBytes: 2097152, currentBytes: 1048576, speed: 2048 }, "1.0 MB of 2.0 MB \u00b7 2 KB/s \u00b7 9 min left", ["Cancel", "\u00d7"]],
    [{ ...running, ...resumes, totalBytes: 2097152, currentBytes: 1048576, speed: 104858 }, "1.0 MB of 2.0 MB \u00b7 102 KB/s \u00b7 10 s left", ["Pause", "Cancel", "\u00d7"]],
    [{ ...running, totalBytes: 9e9, currentBytes: 0, speed: 1048576 }, "0 B of 8.38 GB \u00b7 1.0 MB/s \u00b7 2 h 24 min left", ["Cancel", "\u00d7"]],
    [{ ...running, currentBytes: 2048, speed: 1024 }, "2 KB \u00b7 1 KB/s", ["Cancel", "\u00d7"]],
    [{ ...done, totalBytes: 500 }, "Done \u00b7 500 B", ["Open", "Show in folder", "\u00d7"]],
    [{ stopped: true, succeeded: false, error: {} }, "Failed", ["Retry", "\u00d7"]],
    [{ stopped: true, succeeded: false, error: {}, ...resumes, totalBytes: 2048, currentBytes: 1024 }, "Failed \u00b7 1 KB of 2 KB saved", ["Retry", "\u00d7"]],
    [canceled, "Canceled", ["Retry", "\u00d7"]],
    [{ ...canceled, ...resumes, totalBytes: 2048, currentBytes: 1024 }, "Paused \u00b7 1 KB of 2 KB", ["Resume", "Cancel", "\u00d7"]],
    // what was saved of a file whose server cannot continue it is not a pause
    [{ ...canceled, hasPartialData: true, saver: { entityID: null } }, "Canceled", ["Retry", "\u00d7"]],
    [{ ...canceled, hasPartialData: true, saver: { entityID: "/20971520/" } }, "Canceled", ["Retry", "\u00d7"]],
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

test("taking an unfinished download off the list stops it and removes what it had saved", async () => {
  for (let [state, removes] of [[{ ...canceled, hasPartialData: true }, true], [{ stopped: true, succeeded: false, error: {} }, true], [done, false], [running, true]]) {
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
  assert.equal(win.lists.PRIVATE.views.size, 0);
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
    return win.log.created.at(-1).target.path.split("\\").pop();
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
    assert.equal(win.log.created.at(-1).target.path, "C:\\Downloads\\" + expected, url);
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

const tick = () => new Promise(resolve => setImmediate(resolve));

async function shown(state, name) {
  let win = await open(engine());
  let d = download(state, name);
  await win.list.add(d);
  win.downloads.open();
  return { ...win, d, row: () => win.rows()[0] };
}

test("Pause keeps what was saved, Resume goes on, Cancel removes it", async () => {
  let win = await shown({ ...running, ...resumes });
  win.press(win.row(), "Pause");
  assert.deepEqual(win.d.calls, ["cancel"]);
  win.list.change(win.d, {});
  assert.deepEqual(win.buttons(win.row()), ["Resume", "Cancel", "\u00d7"]);
  win.press(win.row(), "Resume");
  assert.equal(win.d.starts, 1);
  win.list.change(win.d, running);
  win.press(win.row(), "Cancel");
  await tick();
  assert.deepEqual(win.d.calls, ["cancel", "cancel", "removePartialData"]);
});

test("a saved link can be paused: it is written to a part file that is kept", async () => {
  let win = await open(engine());
  await win.downloads.saveUrl("https://a.example/big.iso");
  let options = win.log.created[0];
  assert.equal(options.tryToKeepPartialData, true);
  assert.equal(options.target.path, "C:\\Downloads\\big.iso");
  assert.match(options.target.partFilePath, /^C:\\Downloads\\big\.iso\.\w+\.part$/);
});

test("Retry starts over when the file cannot be continued any more", async () => {
  for (let [result, calls] of [[100, ["removePartialData"]], [101, ["removePartialData"]], [7, []]]) {
    let win = await shown({ stopped: true, succeeded: false, error: { result }, ...resumes });
    win.press(win.row(), "Retry");
    await tick();
    assert.deepEqual(win.d.calls, calls, "error " + result);
    assert.equal(win.d.starts, 1);
  }
});

test("Open and Show in folder say so when the file is gone", async () => {
  let there = await shown(done, "here.zip");
  there.press(there.row(), "Open");
  there.press(there.row(), "Show in folder");
  await tick();
  assert.deepEqual(there.d.calls, ["launch", "show"]);
  let gone = await shown(done, "gone.zip");
  gone.press(gone.row(), "Open");
  gone.press(gone.row(), "Show in folder");
  await tick();
  assert.deepEqual(gone.d.calls, []);
  assert.deepEqual(gone.log.toasts, ["gone.zip was moved or deleted", "gone.zip was moved or deleted"]);
});

test("while only the numbers move, a button stays the same button", async () => {
  let win = await shown({ ...running, totalBytes: 100, currentBytes: 10, hasProgress: true, progress: 10 });
  let button = win.row().querySelector("button");
  win.list.change(win.d, { currentBytes: 50, progress: 50 });
  assert.equal(win.row().querySelector("button"), button);
  assert.equal(win.row().querySelector(".dlstat").textContent, "50 B of 100 B");
  assert.equal(win.row().querySelector(".dlbar").getAttribute("aria-valuenow"), "50");
  assert.equal(win.row().querySelector("i").style.width, "50%");
  win.list.change(win.d, done);
  assert.deepEqual(win.buttons(win.row()), ["Open", "Show in folder", "\u00d7"]);
});

// ---------- closing ----------
const closeByOs = win => {
  let event = {};
  win.window.emit("close", event);
  return !!event.defaultPrevented;
};

test("closing the last window with a download running asks, and keeping it is the default", async () => {
  let win = await shown({ ...running, ...resumes });
  await win.downloads.closeWindow();
  assert.equal(win.window.closed, undefined);
  assert.equal(closeByOs(win), true, "Alt+F4 and the taskbar too");
  assert.deepEqual(win.d.calls, []);
  assert.equal(win.log.asked[0].title, "A download is still running");
  assert.equal(win.log.asked[0].text, "It will be paused. You can resume it the next time you open Cold Fox.");
  assert.deepEqual(win.log.asked[0].buttons, ["Close anyway", "Keep downloading"]);
  assert.ok(win.log.asked[0].flags & (1 << 24), "the second button is the default");
});

test("Close anyway pauses what can be resumed and removes the rest, then closes", async () => {
  let lists = engine();
  let win = await open(lists);
  let kept = download({ ...running, ...resumes });
  let lost = download(running);
  let paused = download({ ...canceled, ...resumes });
  for (let d of [kept, lost, paused]) {
    await win.list.add(d);
  }
  await lists.PRIVATE.add(download(running, "secret.zip"));
  win.answers.push(0);
  await win.downloads.closeWindow();
  assert.equal(win.window.closed, true);
  assert.equal(win.log.asked[0].title, "3 downloads are still running");
  assert.equal(win.log.asked[0].text, "1 will be paused, to resume next time. 2 will be canceled and their unfinished files removed.");
  assert.deepEqual(kept.calls, ["cancel"]);
  assert.deepEqual(lost.calls, ["finalize true"]);
  assert.deepEqual(lists.PRIVATE.downloads[0].calls, ["finalize true"], "a private one leaves no file behind");
  assert.deepEqual(paused.calls, [], "one already paused stays so");
});

test("no question without a running download, or while another window keeps Cold Fox open", async () => {
  let win = await shown({ ...canceled, ...resumes });
  await win.downloads.closeWindow();
  assert.equal(win.window.closed, true);
  assert.equal(win.log.asked.length, 0);

  let lists = engine();
  let first = await open(lists);
  let second = await open(lists);
  await first.list.add(download());
  assert.equal(closeByOs(first), false);
  await first.downloads.closeWindow();
  assert.equal(first.window.closed, true);
  assert.equal(second.log.asked.length, 0);
  assert.equal(closeByOs(second), true, "now it is the last one");

  // a private window that stays open keeps the normal downloads going
  let other = engine();
  let normal = await open(other);
  let secret = await open(other, { isPrivate: true });
  await normal.list.add(download());
  await normal.downloads.closeWindow();
  assert.equal(normal.window.closed, true);
  assert.equal(normal.log.asked.length, 0);
  assert.equal(closeByOs(secret), true, "and closing it then asks about them");
});

test("closing the last private window asks about private downloads only", async () => {
  let lists = engine();
  let normal = await open(lists);
  await normal.list.add(download(running, "normal.zip"));
  let secret = await open(lists, { isPrivate: true });
  await secret.downloads.closeWindow();
  assert.equal(secret.window.closed, true, "a normal download goes on");
  assert.equal(secret.log.asked.length, 0);

  let again = await open(lists, { isPrivate: true });
  let d = download({ ...running, ...resumes }, "secret.zip");
  await again.list.add(d);
  again.answers.push(0);
  await again.downloads.closeWindow();
  assert.equal(again.log.asked[0].text, "It will be canceled and its unfinished file removed.");
  assert.deepEqual(d.calls, ["finalize true"]);
  assert.deepEqual(lists.PUBLIC.downloads[0].calls, []);
});

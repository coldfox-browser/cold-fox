/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Downloads: saves files without a dialog, shows them in a panel under a toolbar button,
// and asks before a window is closed that would stop one.

const { Downloads } = ChromeUtils.importESModule("resource://gre/modules/Downloads.sys.mjs");
const { DownloadPaths } = ChromeUtils.importESModule("resource://gre/modules/DownloadPaths.sys.mjs");
const { FileUtils: DlFileUtils } = ChromeUtils.importESModule("resource://gre/modules/FileUtils.sys.mjs");
const { registerDownloadDialog } = ChromeUtils.importESModule("resource:///modules/DownloadDialog.sys.mjs");

function fmtBytes(n) {
  if (!(n >= 0)) {
    return "";
  }
  if (n < 1024) {
    return n + " B";
  }
  if (n < 1048576) {
    return (n / 1024).toFixed(0) + " KB";
  }
  if (n < 1073741824) {
    return ColdFoxL10n.decimal((n / 1048576).toFixed(1)) + " MB";
  }
  return ColdFoxL10n.decimal((n / 1073741824).toFixed(2)) + " GB";
}

// How much longer at this speed.
function fmtLeft(seconds) {
  if (!(seconds >= 0 && seconds < Infinity)) {
    return "";
  }
  if (seconds <= 59) {
    return tr("{s} s left", { s: Math.max(1, Math.ceil(seconds)) });
  }
  let min = Math.ceil(seconds / 60);
  return min < 60 ? tr("{min} min left", { min }) : tr("{h} h {min} min left", { h: Math.floor(min / 60), min: min % 60 });
}

// Whether a download can go on from where it is. The engine keeps what it saved even of a
// file its server cannot continue. Its "entity ID" is ETag/size/date: without an ETag or a
// date there is no telling that the file is the same one, and such servers do not continue.
const resumable = d => !!(d.hasPartialData && d.saver?.entityID && !/^\/[^/]*\/$/.test(d.saver.entityID));

// A data: address carries its content instead of a name: its type gives the ending.
const DATA_ENDINGS = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/avif": "avif",
  "image/svg+xml": "svg",
  "image/bmp": "bmp",
  "image/x-icon": "ico",
  "text/plain": "txt",
  "text/csv": "csv",
  "text/html": "html",
  "application/json": "json",
  "application/pdf": "pdf",
  "audio/mpeg": "mp3",
  "video/mp4": "mp4",
};

const ColdFoxDownloads = {
  list: null,
  items: [],
  panel: null,
  _announced: new WeakSet(),
  // every download of both kinds of window: closing the last window stops them all
  all: { PUBLIC: new Set(), PRIVATE: new Set() },
  _keys: new WeakMap(), // download -> its number in this window
  _rows: new WeakMap(), // download -> its row
  _layout: null,
  _stopping: false,

  async init() {
    // Our own, silent "save this file" step (components/DownloadDialog.sys.mjs).
    try {
      registerDownloadDialog();
    } catch (e) {
      console.error(e);
    }
    this.panel = $("dlpanel");
    // Alt+F4 and the taskbar. The window's own button and Ctrl+Shift+W call closeWindow().
    window.addEventListener("close", e => {
      if (this._stopping || this.atRisk().length) {
        e.preventDefault();
        this.closeWindow().catch(console.error);
      }
    });
    $("dl-btn").addEventListener("click", e => {
      e.stopPropagation();
      this.toggle();
    });
    document.addEventListener("mousedown", e => {
      if (!this.panel.hidden && !this.panel.contains(e.target) && !$("dl-btn").contains(e.target)) {
        this.close();
      }
    }, true);
    // Each kind of window shows its own downloads; private ones are never written to disk.
    this.list = await Downloads.getList(PRIVATE ? Downloads.PRIVATE : Downloads.PUBLIC);
    // the first private window starts without what an earlier private session downloaded
    if (PRIVATE && [...Services.wm.getEnumerator("coldfox:private")].length === 1) {
      await this.list.removeFinished();
    }
    // addView first hands over what is in the list already. Of those only one still on
    // its way opens the panel, not a download that failed or was canceled long ago.
    let listed = false;
    const view = {
      onDownloadAdded: d => {
        this.items.unshift(d);
        $("dl-btn").hidden = false;
        if (!listed && d.succeeded) {
          d._cfDone = true; // finished before this window: nothing to announce
        }
        if (!this._announced.has(d) && !d.succeeded && (listed || !d.stopped)) {
          this._announced.add(d);
          // not over a panel the person is working in: the button and the message say it
          if (!globalThis.dropDownOpen?.()) {
            this.open();
          }
        }
        this.changed();
      },
      onDownloadChanged: d => {
        if (d.succeeded && !d._cfDone) {
          d._cfDone = true;
          showToast(tr("Download finished: {name}", { name: this.name(d) }));
          if (typeof sfx === "function") {
            sfx("bookmark");
          }
        }
        this.changed();
      },
      onDownloadRemoved: d => {
        this.items = this.items.filter(x => x !== d);
        $("dl-btn").hidden = !this.items.length;
        this.changed();
      },
    };
    await this.list.addView(view);
    listed = true;
    // the list outlives the window: stop telling a closed one about downloads
    window.addEventListener("unload", () => this.list.removeView(view));
    for (let kind of ["PUBLIC", "PRIVATE"]) {
      await this.watch(kind);
    }
  },

  async watch(kind) {
    let list = await Downloads.getList(Downloads[kind]);
    let set = this.all[kind];
    let view = {
      onDownloadAdded: d => set.add(d),
      onDownloadRemoved: d => set.delete(d),
    };
    await list.addView(view);
    window.addEventListener("unload", () => list.removeView(view));
  },

  // The downloads that closing this window would stop: all of them with the last window,
  // the private ones with the last private window.
  atRisk() {
    let open = type => [...Services.wm.getEnumerator(type)].filter(w => w !== window && !w.closed).length;
    let privates = open("coldfox:private");
    let kinds = !privates && !open("coldfox:main") ? ["PUBLIC", "PRIVATE"] : PRIVATE && !privates ? ["PRIVATE"] : [];
    return kinds.flatMap(kind => [...this.all[kind]].filter(d => !d.stopped));
  },

  // A normal download that can be resumed waits for the next start. A private one, or one
  // that would have to start over, is canceled and its unfinished file removed.
  keeps(d) {
    return this.all.PUBLIC.has(d) && resumable(d);
  },

  async closeWindow() {
    if (this._stopping) {
      return;
    }
    let running = this.atRisk();
    if (running.length) {
      if (!this.confirmStop(running)) {
        return;
      }
      this._stopping = true;
      // what finished while the question was up is left alone by both calls
      await Promise.all(running.map(d => (this.keeps(d) ? d.cancel() : d.finalize(true)).catch(console.error)));
    }
    window.close();
  },

  confirmStop(running) {
    let n = running.length;
    let kept = running.filter(d => this.keeps(d)).length;
    let lost = n - kept;
    let text;
    if (!lost) {
      text = tr(n === 1 ? "It will be paused. You can resume it the next time you open Cold Fox." : "They will be paused. You can resume them the next time you open Cold Fox.");
    } else if (!kept) {
      text = n === 1 ? "It will be canceled and its unfinished file removed." : "They will be canceled and their unfinished files removed.";
    } else {
      text = tr("{kept} will be paused, to resume next time.", { kept }) + " " +
        tr(lost === 1 ? "{lost} will be canceled and its unfinished file removed." : "{lost} will be canceled and their unfinished files removed.", { lost });
    }
    const P = Ci.nsIPromptService;
    // the second button is the default, and what Esc answers: a slip stops nothing
    let flags = P.BUTTON_POS_0 * P.BUTTON_TITLE_IS_STRING + P.BUTTON_POS_1 * P.BUTTON_TITLE_IS_STRING + P.BUTTON_POS_1_DEFAULT;
    return Services.prompt.confirmEx(window, n === 1 ? tr("A download is still running") : tr("{n} downloads are still running", { n }),
      tr(text), flags, tr("Close anyway"), tr("Keep downloading"), null, null, {}) === 0;
  },

  name(d) {
    return d.target?.path ? PathUtils.filename(d.target.path) : "download";
  },

  // The file name a saved address is given.
  nameFor(url) {
    if (/^data:/i.test(url)) {
      let type = url.slice(5).split(/[;,]/)[0].toLowerCase() || "text/plain";
      return DATA_ENDINGS[type] ? "download." + DATA_ENDINGS[type] : "download";
    }
    try {
      return decodeURIComponent(new URL(url).pathname.split("/").filter(Boolean).pop() || "download");
    } catch (e) {
      return "download";
    }
  },

  toggle() {
    // in full screen an open panel is not drawn: show it rather than close it
    if (this.panel.hidden || document.fullscreenElement) {
      leaveFullScreen();
      globalThis.closeDropDowns?.();
      this.open();
      // only when asked for: a download that starts must not take the focus
      globalThis.ColdFoxA11y?.opened(this.panel);
    } else {
      this.close();
    }
  },

  open() {
    this.render();
    this.panel.hidden = false;
  },

  close() {
    globalThis.ColdFoxA11y?.closing(this.panel);
    this.panel.hidden = true;
  },

  changed() {
    let active = this.items.filter(d => !d.stopped);
    let btn = $("dl-btn");
    btn.toggleAttribute("active", active.length > 0);
    let pct = active.length && active.every(d => d.hasProgress) ? Math.round(active.reduce((a, d) => a + d.progress, 0) / active.length) : -1;
    $("dl-pct").textContent = pct >= 0 ? pct + "%" : "";
    btn.title = active.length ? (active.length === 1 ? tr("Downloading 1 file") : tr("Downloading {n} files", { n: active.length })) : "Downloads (Ctrl+J)";
    if (!this.panel.hidden) {
      this.render();
    }
  },

  status(d) {
    if (d.succeeded) {
      return tr("Done") + (d.totalBytes > 0 ? " \u00b7 " + fmtBytes(d.totalBytes) : "");
    }
    let got = d.totalBytes > 0 ? tr("{current} of {total}", { current: fmtBytes(d.currentBytes), total: fmtBytes(d.totalBytes) }) : fmtBytes(d.currentBytes);
    if (d.error) {
      return tr("Failed") + (resumable(d) ? " \u00b7 " + tr("{size} saved", { size: got }) : "");
    }
    if (d.canceled) {
      return resumable(d) ? tr("Paused") + " \u00b7 " + got : tr("Canceled");
    }
    if (!(d.speed > 0)) {
      return got;
    }
    let left = d.totalBytes > 0 ? fmtLeft((d.totalBytes - d.currentBytes) / d.speed) : "";
    return got + " \u00b7 " + fmtBytes(d.speed) + "/s" + (left ? " \u00b7 " + left : "");
  },

  // The buttons a download has now, before "remove".
  actions(d) {
    if (d.succeeded) {
      return [["Open", () => this.openFile(d)], ["Show in folder", () => this.showFile(d)]];
    }
    let cancel = ["Cancel", () => this.cancel(d)];
    if (!d.stopped) {
      return resumable(d) ? [["Pause", () => d.cancel()], cancel] : [cancel];
    }
    return d.canceled && resumable(d) ? [["Resume", () => d.start()], cancel] : [["Retry", () => this.retry(d)]];
  },

  // Cancel means gone: what was saved goes too. (Pause keeps it.)
  async cancel(d) {
    await d.cancel();
    await d.removePartialData();
  },

  async retry(d) {
    // the file changed on the server, or it no longer continues files: start over
    if (d.error && [Cr.NS_ERROR_ENTITY_CHANGED, Cr.NS_ERROR_NOT_RESUMABLE].includes(d.error.result)) {
      await d.removePartialData();
    }
    await d.start();
  },

  async openFile(d) {
    if (!(await this.stillThere(d))) {
      return;
    }
    try {
      await d.launch();
    } catch (e) {
      console.error(e);
      showToast(tr("Could not open {name}", { name: this.name(d) }));
    }
  },

  async showFile(d) {
    if (await this.stillThere(d)) {
      await d.showContainingDirectory();
    }
  },

  async stillThere(d) {
    let there = await IOUtils.exists(d.target.path);
    if (!there) {
      showToast(tr("{name} was moved or deleted", { name: this.name(d) }));
    }
    return there;
  },

  render() {
    let box = this.panel;
    let shown = this.items.slice(0, 30);
    for (let d of shown) {
      if (!this._keys.has(d)) {
        this._keys.set(d, (this._lastKey = (this._lastKey || 0) + 1));
      }
    }
    // While only the numbers move, the rows stay: a button redrawn between the press and
    // the release of the mouse would lose the click.
    let layout = shown.map(d => [this._keys.get(d), d.stopped, !!d.error, !!d.hasProgress, ...this.actions(d).map(a => a[0])].join()).join("|");
    if (layout === this._layout && box.firstChild) {
      shown.forEach(d => this.paint(d));
      return;
    }
    this._layout = layout;
    let head = el("div", { class: "dlhead" }, el("b", { text: "Downloads" }));
    let clear = el("button", { type: "button", class: "dlbtn", "data-key": "clear", text: "Clear finished" });
    clear.addEventListener("click", () => this.list.removeFinished());
    let folder = el("button", { type: "button", class: "dlbtn", "data-key": "folder", text: "Open folder" });
    folder.addEventListener("click", async () => {
      try {
        let dir = await Downloads.getPreferredDownloadsDirectory();
        new DlFileUtils.File(dir).reveal();
      } catch (e) {
        console.error(e);
      }
    });
    head.append(el("span", { class: "dlspace" }), clear, folder);
    let rows = shown.map(d => this.row(d));
    if (!rows.length) {
      rows = [el("div", { class: "dlempty", text: "No downloads yet." })];
    }
    // redrawn while a download runs: the focus stays on the same button
    let restore = globalThis.ColdFoxA11y?.keepFocus(box);
    let was = restore && document.activeElement?.dataset?.key;
    box.replaceChildren(head, el("div", { class: "dllist" }, ...rows));
    restore?.();
    // A finished download has "Open" where "Pause" or "Cancel" was: the key press meant to
    // stop the file must not run it. The focus goes to the row's "remove" button instead.
    let now = restore && document.activeElement;
    let key = now?.dataset?.key;
    if ((key?.endsWith("Open") || key?.endsWith("Show in folder")) && key !== was && box.contains(now)) {
      [...now.parentNode.children].at(-1).focus();
    }
  },

  row(d) {
    let bar = d.stopped ? "" : el("span", { class: "dlbar", role: "progressbar", "aria-label": this.name(d), "aria-valuemin": "0", "aria-valuemax": "100" }, el("i"));
    let r = el("div", { class: "dlrow" + (d.error ? " err" : "") },
      el("div", { class: "dlmain" },
        el("b", { class: "dlname" }),
        el("span", { class: "dlstat" }),
        bar),
      el("div", { class: "dlact" }));
    let act = r.querySelector(".dlact");
    const btn = (label, fn, spoken = label) => {
      let b = el("button", { type: "button", class: "dlbtn", "aria-label": tr(spoken) + " " + this.name(d), "data-key": this._keys.get(d) + label, text: label });
      b.addEventListener("click", e => {
        e.stopPropagation();
        Promise.resolve(fn()).catch(console.error);
      });
      act.append(b);
    };
    for (let [label, fn] of this.actions(d)) {
      btn(label, fn);
    }
    btn("\u00d7", () => this.remove(d), "Remove from list:");
    this._rows.set(d, r);
    this.paint(d);
    return r;
  },

  // What changes while a download runs.
  paint(d) {
    let r = this._rows.get(d);
    let name = r.querySelector(".dlname");
    name.textContent = this.name(d);
    name.setAttribute("title", d.source?.url || "");
    r.querySelector(".dlstat").textContent = this.status(d);
    let bar = r.querySelector(".dlbar");
    if (bar) {
      bar.querySelector("i").style.width = (d.hasProgress ? d.progress : 5) + "%";
      if (d.hasProgress) {
        bar.setAttribute("aria-valuenow", d.progress);
      }
    }
  },

  // Off the list. A download under way is stopped, and one paused or failed half way takes
  // what it had saved with it: off the list, nothing else would ever stop or remove it.
  async remove(d) {
    let unfinished = !d.succeeded;
    await this.list.remove(d);
    if (unfinished) {
      await d.finalize(true);
    }
  },

  // Save a link or an image from the page menu.
  async saveUrl(url) {
    let dir = await Downloads.getPreferredDownloadsDirectory();
    let name = this.nameFor(url);
    let file = DownloadPaths.createNiceUniqueFile(new DlFileUtils.File(PathUtils.join(dir, DownloadPaths.sanitize(name) || "download")));
    // a ".part" file and what it has so far are kept, so that it can be paused and resumed
    let partFilePath = file.path + "." + Math.random().toString(36).slice(2, 8) + ".part";
    let d = await Downloads.createDownload({ source: { url, isPrivate: PRIVATE }, target: { path: file.path, partFilePath }, tryToKeepPartialData: true });
    await this.list.add(d);
    d.start().catch(() => {});
  },
};

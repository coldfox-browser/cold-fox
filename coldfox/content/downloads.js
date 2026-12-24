/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Downloads: saves files without a dialog, shows them in a panel under a toolbar button.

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
    return (n / 1048576).toFixed(1) + " MB";
  }
  return (n / 1073741824).toFixed(2) + " GB";
}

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

  async init() {
    // Our own, silent "save this file" step (components/DownloadDialog.sys.mjs).
    try {
      registerDownloadDialog();
    } catch (e) {
      console.error(e);
    }
    this.panel = $("dlpanel");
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
          this.open();
        }
        this.changed();
      },
      onDownloadChanged: d => {
        if (d.succeeded && !d._cfDone) {
          d._cfDone = true;
          showToast("Download finished: " + this.name(d));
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
    btn.title = active.length ? "Downloading " + active.length + " file" + (active.length > 1 ? "s" : "") : "Downloads (Ctrl+J)";
    if (!this.panel.hidden) {
      this.render();
    }
  },

  status(d) {
    if (d.succeeded) {
      return "Done" + (d.totalBytes > 0 ? " \u00b7 " + fmtBytes(d.totalBytes) : "");
    }
    if (d.error) {
      return "Failed";
    }
    if (d.canceled) {
      return d.hasPartialData ? "Paused" : "Canceled";
    }
    let t = d.totalBytes > 0 ? fmtBytes(d.currentBytes) + " of " + fmtBytes(d.totalBytes) : fmtBytes(d.currentBytes);
    return t + (d.speed > 0 ? " \u00b7 " + fmtBytes(d.speed) + "/s" : "");
  },

  render() {
    let box = this.panel;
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
    let rows = this.items.slice(0, 30).map(d => this.row(d));
    if (!rows.length) {
      rows = [el("div", { class: "dlempty", text: "No downloads yet." })];
    }
    // redrawn while a download runs: the focus stays on the same button
    let restore = globalThis.ColdFoxA11y?.keepFocus(box);
    let was = restore && document.activeElement?.dataset?.key;
    box.replaceChildren(head, el("div", { class: "dllist" }, ...rows));
    restore?.();
    // A finished download has "Open" where "Cancel" was: the key press meant to stop the
    // file must not run it. The focus goes to the row's "remove" button instead.
    let now = restore && document.activeElement;
    if (now?.dataset?.key?.endsWith("Open") && now.dataset.key !== was && box.contains(now)) {
      [...now.parentNode.children].at(-1).focus();
    }
  },

  row(d) {
    let bar = el("i", { style: "width:" + (d.succeeded ? 100 : d.hasProgress ? d.progress : 5) + "%" });
    let r = el("div", { class: "dlrow" + (d.error ? " err" : "") },
      el("div", { class: "dlmain" },
        el("b", { class: "dlname", text: this.name(d), title: d.source?.url || "" }),
        el("span", { class: "dlstat", text: this.status(d) }),
        d.stopped ? "" : el("span", { class: "dlbar", role: "progressbar", "aria-label": this.name(d), "aria-valuemin": "0", "aria-valuemax": "100", ...(d.hasProgress ? { "aria-valuenow": d.progress } : {}) }, bar)),
      el("div", { class: "dlact" }));
    let act = r.querySelector(".dlact");
    d._cfKey ||= (this._keys = (this._keys || 0) + 1);
    const btn = (label, fn, spoken = label) => {
      let b = el("button", { type: "button", class: "dlbtn", "aria-label": spoken + " " + this.name(d), "data-key": d._cfKey + label, text: label });
      b.addEventListener("click", e => {
        e.stopPropagation();
        Promise.resolve(fn()).catch(console.error);
      });
      act.append(b);
    };
    if (d.succeeded) {
      btn("Open", () => d.launch());
      btn("Show", () => d.showContainingDirectory());
    } else if (!d.stopped) {
      btn("Cancel", () => d.cancel());
    } else {
      btn("Retry", () => d.start());
    }
    btn("\u00d7", () => this.remove(d), "Remove from list:");
    return r;
  },

  // Off the list. A download paused or failed half way takes what it had saved with it:
  // once off the list nothing else would ever remove that from Downloads.
  async remove(d) {
    let unfinished = d.stopped && !d.succeeded;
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
    let d = await Downloads.createDownload({ source: { url, isPrivate: PRIVATE }, target: file.path });
    await this.list.add(d);
    d.start().catch(() => {});
  },
};

/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Downloads: saves files without a dialog, shows them in a panel under a toolbar button.

const { Downloads } = ChromeUtils.importESModule("resource://gre/modules/Downloads.sys.mjs");
const { DownloadPaths } = ChromeUtils.importESModule("resource://gre/modules/DownloadPaths.sys.mjs");
const { FileUtils: DlFileUtils } = ChromeUtils.importESModule("resource://gre/modules/FileUtils.sys.mjs");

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

const ColdFoxDownloads = {
  list: null,
  items: [],
  panel: null,
  _announced: new WeakSet(),

  async init() {
    // Our own, silent "save this file" step instead of Firefox's dialog.
    const impl = {
      QueryInterface: ChromeUtils.generateQI([Ci.nsIHelperAppLauncherDialog]),
      show(launcher, ctx, reason) {
        (window.__cfh ||= []).push("show");
        launcher.MIMEInfo.preferredAction = Ci.nsIMIMEInfo.saveToDisk;
        launcher.saveToDisk(null, false);
      },
      promptForSaveToFileAsync(launcher, ctx, suggestedName, suggestedExt, forcePrompt) {
        (window.__cfh ||= []).push("prompt " + suggestedName);
        (async () => {
          let dir = await Downloads.getPreferredDownloadsDirectory();
          let name = (suggestedName || "download") + (suggestedName && suggestedName.includes(".") ? "" : suggestedExt || "");
          name = DownloadPaths.sanitize(name) || "download";
          let file = new DlFileUtils.File(PathUtils.join(dir, name));
          file = DownloadPaths.createNiceUniqueFile(file);
          launcher.saveDestinationAvailable(file, true);
          (window.__cfh ||= []).push("saved " + file.path);
        })().catch(e => {
          (window.__cfh ||= []).push("err " + e);
          console.error(e);
          launcher.saveDestinationAvailable(null);
        });
      },
    };
    try {
      Components.manager.QueryInterface(Ci.nsIComponentRegistrar).registerFactory(
        Components.ID("{8d2c7b1e-5a64-4f0e-9c3a-2b1f6e7d4a90}"), "ColdFoxHelperDialog",
        "@mozilla.org/helperapplauncherdialog;1",
        { QueryInterface: ChromeUtils.generateQI([Ci.nsIFactory]), createInstance: iid => impl.QueryInterface(iid) });
    } catch (e) {
      (window.__cfh ||= []).push("register failed " + e);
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
    await this.list.addView({
      onDownloadAdded: d => {
        this.items.unshift(d);
        $("dl-btn").hidden = false;
        if (!this._announced.has(d) && !d.succeeded) {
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
    });
  },

  name(d) {
    return d.target?.path ? PathUtils.filename(d.target.path) : "download";
  },

  toggle() {
    this.panel.hidden ? this.open() : this.close();
  },

  open() {
    this.render();
    this.panel.hidden = false;
  },

  close() {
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
    let clear = el("button", { type: "button", class: "dlbtn", text: "Clear finished" });
    clear.addEventListener("click", () => this.list.removeFinished());
    let folder = el("button", { type: "button", class: "dlbtn", text: "Open folder" });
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
    box.replaceChildren(head, el("div", { class: "dllist" }, ...rows));
  },

  row(d) {
    let bar = el("i", { style: "width:" + (d.succeeded ? 100 : d.hasProgress ? d.progress : 5) + "%" });
    let r = el("div", { class: "dlrow" + (d.error ? " err" : "") },
      el("div", { class: "dlmain" },
        el("b", { class: "dlname", text: this.name(d), title: d.source?.url || "" }),
        el("span", { class: "dlstat", text: this.status(d) }),
        d.stopped ? "" : el("span", { class: "dlbar" }, bar)),
      el("div", { class: "dlact" }));
    let act = r.querySelector(".dlact");
    const btn = (label, fn) => {
      let b = el("button", { type: "button", class: "dlbtn", text: label });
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
    btn("\u00d7", () => this.list.remove(d));
    return r;
  },

  // Save a link or an image from the page menu.
  async saveUrl(url) {
    let dir = await Downloads.getPreferredDownloadsDirectory();
    let name = "download";
    try {
      name = decodeURIComponent(new URL(url).pathname.split("/").filter(Boolean).pop() || "download");
    } catch (e) {}
    let file = DownloadPaths.createNiceUniqueFile(new DlFileUtils.File(PathUtils.join(dir, DownloadPaths.sanitize(name) || "download")));
    let d = await Downloads.createDownload({ source: { url, isPrivate: PRIVATE }, target: file.path });
    await this.list.add(d);
    d.start().catch(() => {});
  },
};

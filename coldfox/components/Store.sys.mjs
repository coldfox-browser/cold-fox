/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Cold Fox's own small stores for bookmarks and history (JSON files in the
// profile). Kept deliberately simple and readable. There is one copy for every
// window, so two windows never overwrite each other's changes.

const { setTimeout, clearTimeout } = ChromeUtils.importESModule("resource://gre/modules/Timer.sys.mjs");
const { AsyncShutdown } = ChromeUtils.importESModule("resource://gre/modules/AsyncShutdown.sys.mjs");

// New objects made here: entries must outlive the window that handed them over.
const entry = it => ({ ...it });

export const ColdFoxStore = {
  bookmarks: [], // { title, url, folder }
  history: [], // { title, url, time }
  _timers: new Map(), // kind -> timer of a save that has not run yet
  _writes: new Map(), // kind -> the last write, so writes of one file never overlap
  _loading: null,

  _path(name) {
    return PathUtils.join(PathUtils.profileDir, name);
  },

  load() {
    return (this._loading ||= this._load());
  },

  async _load() {
    AsyncShutdown.profileBeforeChange.addBlocker("Cold Fox: save bookmarks and history", () => this.flush());
    for (let kind of ["bookmarks", "history"]) {
      let path = this._path(kind + ".json");
      if (!(await IOUtils.exists(path))) {
        continue; // first run: nothing saved yet
      }
      try {
        let data = await IOUtils.readJSON(path);
        if (!Array.isArray(data)) {
          throw new Error("not a list");
        }
        this[kind] = data.filter(it => typeof it?.url === "string");
      } catch (e) {
        // Keep what is there: the next save would replace it with a nearly empty list.
        console.error("ColdFox: could not read " + kind, e);
        await IOUtils.copy(path, path + ".broken-" + Date.now()).catch(console.error);
      }
    }
  },

  _write(kind) {
    this._timers.delete(kind);
    let path = this._path(kind + ".json");
    // Written to a second file first, so a crash half way leaves the old one whole.
    let write = (this._writes.get(kind) || Promise.resolve())
      .then(() => IOUtils.writeJSON(path, this[kind], { tmpPath: path + ".tmp" }))
      .catch(console.error);
    this._writes.set(kind, write);
    return write;
  },

  _save(kind) {
    clearTimeout(this._timers.get(kind));
    this._timers.set(kind, setTimeout(() => this._write(kind), 1500));
  },

  // Writes whatever is still waiting. Runs when the browser closes.
  async flush() {
    for (let [kind, timer] of [...this._timers]) {
      clearTimeout(timer);
      this._write(kind);
    }
    await Promise.all(this._writes.values());
  },

  isBookmarked(url) {
    return this.bookmarks.some(b => b.url === url);
  },

  toggleBookmark(title, url) {
    let i = this.bookmarks.findIndex(b => b.url === url);
    if (i >= 0) {
      this.bookmarks.splice(i, 1);
    } else {
      this.bookmarks.unshift({ title: title || url, url, folder: "" });
      Services.wm.getMostRecentWindow("coldfox:main")?.sfx?.("bookmark");
    }
    this._save("bookmarks");
    return i < 0;
  },

  removeBookmark(url) {
    this.bookmarks = this.bookmarks.filter(b => b.url !== url);
    this._save("bookmarks");
  },

  clearHistory() {
    this.history = [];
    this._save("history");
  },

  recordVisit(url, title) {
    if (!/^https?:/i.test(url)) {
      return;
    }
    let i = this.history.findIndex(h => h.url === url);
    let visit = i >= 0 ? this.history.splice(i, 1)[0] : { url };
    visit.title = title || visit.title || url;
    visit.time = Date.now();
    this.history.unshift(visit);
    if (this.history.length > 5000) {
      this.history.length = 5000;
    }
    this._save("history");
  },

  // Merge imported entries, skipping addresses we already have.
  merge(kind, items) {
    let seen = new Set(this[kind].map(x => x.url));
    let added = 0;
    for (let it of items) {
      if (it.url && !seen.has(it.url)) {
        seen.add(it.url);
        this[kind].push(entry(it));
        added++;
      }
    }
    if (kind === "history") {
      this.history.sort((a, b) => (b.time || 0) - (a.time || 0));
      this.history.length = Math.min(this.history.length, 5000);
    }
    this._save(kind);
    return added;
  },

  search(query, limit = 6) {
    let q = query.trim().toLowerCase();
    if (!q) {
      return [];
    }
    let out = [];
    let seen = new Set();
    for (let [kind, list] of [["bookmark", this.bookmarks], ["history", this.history]]) {
      for (let it of list) {
        if (out.length >= limit) {
          return out;
        }
        if (!seen.has(it.url) && (it.url.toLowerCase().includes(q) || (it.title || "").toLowerCase().includes(q))) {
          seen.add(it.url);
          out.push({ kind, title: it.title || it.url, url: it.url });
        }
      }
    }
    return out;
  },
};

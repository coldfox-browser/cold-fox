/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Cold Fox's own small stores for bookmarks and history (JSON files in the
// profile). Kept deliberately simple and readable. There is one copy for every
// window, so two windows never overwrite each other's changes.

const { setTimeout, clearTimeout } = ChromeUtils.importESModule("resource://gre/modules/Timer.sys.mjs");
const { AsyncShutdown } = ChromeUtils.importESModule("resource://gre/modules/AsyncShutdown.sys.mjs");

const SAVE_MS = 1500;
const RETRY_MS = 5000;

// New objects made here: entries must outlive the window that handed them over.
const entry = it => ({ ...it });

export const ColdFoxStore = {
  bookmarks: [], // { title, url, folder }
  history: [], // { title, url, time }
  _timers: new Map(), // kind -> timer of a save that has not run yet
  _writes: new Map(), // kind -> the last write, so writes of one file never overlap
  _unread: new Set(), // kinds whose file must be read before it may be written
  _purge: new Set(), // kinds whose leftover copies hold entries that were cleared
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
      let saved = await this._read(kind);
      if (saved) {
        this[kind] = saved;
      } else {
        this._unread.add(kind);
        this._save(kind, RETRY_MS); // reads it again, without waiting for a change
      }
    }
  },

  // The saved list, or null when the file must not be written over: it cannot
  // be read, or it is damaged and no copy of it could be made.
  async _read(kind) {
    let path = this._path(kind + ".json");
    let bytes;
    try {
      if (!(await IOUtils.exists(path))) {
        return []; // first run: nothing saved yet
      }
      bytes = await IOUtils.read(path);
    } catch (e) {
      console.error("ColdFox: could not read " + kind, e);
      return null;
    }
    try {
      let data = JSON.parse(new TextDecoder().decode(bytes));
      if (!Array.isArray(data)) {
        throw new Error("not a list");
      }
      return data.filter(it => typeof it?.url === "string");
    } catch (e) {
      // Keep what is there: the next save would replace it with a nearly empty list.
      console.error("ColdFox: damaged " + kind, e);
      return IOUtils.copy(path, path + ".broken-" + Date.now()).then(() => [], err => {
        console.error(err);
        return null;
      });
    }
  },

  _write(kind) {
    clearTimeout(this._timers.get(kind));
    this._timers.delete(kind);
    let path = this._path(kind + ".json");
    let write = (this._writes.get(kind) || Promise.resolve())
      .then(async () => {
        if (this._unread.has(kind)) {
          let saved = await this._read(kind);
          if (!saved) {
            throw new Error("ColdFox: not saving over unread " + kind);
          }
          // Not when history was cleared while we were reading.
          if (this._unread.delete(kind)) {
            this._add(kind, saved);
          }
        }
        // Written to a second file first, so a crash half way leaves the old one whole.
        await IOUtils.writeJSON(path, this[kind], { tmpPath: path + ".tmp", flush: true });
        if (this._purge.has(kind)) {
          await this._removeLeftovers(kind);
          this._purge.delete(kind);
        }
      })
      .catch(e => {
        console.error(e);
        this._save(kind, RETRY_MS);
      });
    this._writes.set(kind, write);
    return write;
  },

  async _removeLeftovers(kind) {
    let failed;
    for (let file of await IOUtils.getChildren(PathUtils.profileDir)) {
      let name = PathUtils.filename(file);
      if (name === kind + ".json.tmp" || name.startsWith(kind + ".json.broken-")) {
        await IOUtils.remove(file).catch(e => (failed = e));
      }
    }
    if (failed) {
      throw failed;
    }
  },

  // A timer already waiting is left alone: restarting it on every change would
  // put the write off for as long as pages keep being visited.
  _save(kind, delay = SAVE_MS) {
    if (!this._timers.has(kind)) {
      this._timers.set(kind, setTimeout(() => this._write(kind), delay));
    }
  },

  // Writes whatever is still waiting. Runs when the browser closes.
  async flush() {
    // A file held by another program (a virus scanner, a backup) is often free a moment later.
    for (let attempt = 0; attempt < 5; attempt++) {
      for (let kind of [...this._timers.keys()]) {
        this._write(kind);
      }
      await Promise.all(this._writes.values());
      if (!this._timers.size) {
        return;
      }
      await new Promise(resolve => setTimeout(resolve, 200));
    }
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
    this._unread.delete("history"); // what is saved has to go, read or not
    this._purge.add("history");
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
    let added = this._add(kind, items);
    this._save(kind);
    return added;
  },

  _add(kind, items) {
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

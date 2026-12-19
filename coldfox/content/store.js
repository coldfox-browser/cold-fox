/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

// Cold Fox's own small stores for bookmarks and history (JSON files in the
// profile). Kept deliberately simple and readable.
const ColdFoxStore = {
  bookmarks: [], // { title, url, folder }
  history: [], // { title, url, time }
  _timers: new Map(),

  _path(name) {
    return PathUtils.join(PathUtils.profileDir, name);
  },

  async load() {
    for (let kind of ["bookmarks", "history"]) {
      try {
        let data = await IOUtils.readJSON(this._path(kind + ".json"));
        if (Array.isArray(data)) {
          this[kind] = data;
        }
      } catch (e) {
        // First run: nothing saved yet.
      }
    }
  },

  _save(kind) {
    clearTimeout(this._timers.get(kind));
    this._timers.set(kind, setTimeout(() => {
      IOUtils.writeJSON(this._path(kind + ".json"), this[kind]).catch(console.error);
    }, 1500));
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
      if (typeof sfx === "function") {
        sfx("bookmark");
      }
    }
    this._save("bookmarks");
    return i < 0;
  },

  removeBookmark(url) {
    this.bookmarks = this.bookmarks.filter(b => b.url !== url);
    this._save("bookmarks");
  },

  recordVisit(url, title) {
    if (!/^https?:/i.test(url)) {
      return;
    }
    let i = this.history.findIndex(h => h.url === url);
    let entry = i >= 0 ? this.history.splice(i, 1)[0] : { url };
    entry.title = title || entry.title || url;
    entry.time = Date.now();
    this.history.unshift(entry);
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
        this[kind].push(it);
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

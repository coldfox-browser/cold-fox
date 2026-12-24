/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Cold Fox's own small stores for bookmarks and history (JSON files in the
// profile). Kept deliberately simple and readable. There is one copy for every
// window, so two windows never overwrite each other's changes.

const { setTimeout, clearTimeout } = ChromeUtils.importESModule("resource://gre/modules/Timer.sys.mjs");
const { AsyncShutdown } = ChromeUtils.importESModule("resource://gre/modules/AsyncShutdown.sys.mjs");

const { SafeFile } = ChromeUtils.importESModule("resource:///modules/SafeFile.sys.mjs");

const SAVE_MS = 1500;
const RETRY_MS = 5000;
const DAY_MS = 86400000;
// The same page again this soon (a reload, a jump within it) is still the same visit.
const REVISIT_MS = 30000;
const HISTORY_MAX = 50000;
// A page chooses its title and, within the site, its address, both as long as it likes.
// The same limits as in Firefox.
const TITLE_MAX = 4096;
const URL_MAX = 65536;
// A long history takes a while to write out, so it is not written after every page.
const BIG_HISTORY = 5000;
const BIG_SAVE_MS = 10000;

// New objects made here: entries must outlive the window that handed them over.
const entry = it => ({ ...it });

// ---- ranking, for the address bar and tab search ----
// An address as a person types it: without "https://" and "www.".
const bare = text => text.replace(/^[a-z][a-z0-9+.-]*:\/\//, "").replace(/^www\./, "");

// "%C5%82" as the letter it stands for, so it can be typed.
function readable(url) {
  try {
    return url.includes("%") ? decodeURI(url) : url;
  } catch (e) {
    return url;
  }
}

function startsWord(text, term) {
  for (let i = text.indexOf(term); i >= 0; i = text.indexOf(term, i + 1)) {
    if (!i || !/[\p{L}\p{N}]/u.test(text[i - 1])) {
      return true;
    }
  }
  return false;
}

// The words of what was typed.
const terms = query => query.toLowerCase().split(/\s+/).filter(Boolean);

// What is searched of an entry, made once: a long history is searched on every key.
const texts = new WeakMap();
function textOf(it) {
  let text = texts.get(it);
  if (!text || text.title !== it.title || text.url !== it.url) {
    let address = readable(it.url || "").toLowerCase();
    // a saved file may hold anything as a title
    text = { title: it.title, url: it.url, name: String(it.title || "").toLowerCase(), address, short: bare(address) };
    texts.set(it, text);
  }
  return text;
}

// How well a page fits: 0 when a word is in neither its title nor its address. Best is
// the start of the address, then the start of a word, last the middle of one.
function fit(words, it) {
  let { name, address, short } = textOf(it);
  let total = 0;
  for (let word of words) {
    let site = word.includes("/") || word.startsWith("www.") ? bare(word) : word;
    if (site && short.startsWith(site)) {
      total += 10;
    } else if (startsWord(name, word)) {
      total += 6;
    } else if (startsWord(short, word)) {
      total += 4;
    } else if (name.includes(word) || address.includes(word)) {
      total += 1;
    } else {
      return 0;
    }
  }
  return words.length ? total / words.length : 0;
}

// Often and lately visited pages come first; each counts for less as it grows.
function habit(visit, now) {
  if (!visit) {
    return 0;
  }
  let often = Math.min(12, 2 * Math.log2(1 + (visit.visits || 1)));
  let age = Math.max(0, now - (visit.time || 0)) / DAY_MS;
  return often + (visit.time ? 6 / (1 + age / 7) : 0);
}

export const ColdFoxStore = {
  bookmarks: [], // { title, url, folder }
  folders: [], // folder names in the order shown. One level: no folders inside folders.
  history: [], // { title, url, time }
  _timers: new Map(), // kind -> timer of a save that has not run yet
  _writes: new Map(), // kind -> the last write, so writes of one file never overlap
  _unread: new Set(), // kinds whose file must be read before it may be written
  _purge: new Set(), // kinds whose leftover copies hold entries that were cleared
  _loading: null,
  _removals: [], // what was deleted from history before its file could be read

  _path(name) {
    return PathUtils.join(PathUtils.profileDir, name);
  },

  load() {
    return (this._loading ||= this._load());
  },

  async _load() {
    AsyncShutdown.profileBeforeChange.addBlocker("Cold Fox: save bookmarks and history", () => this.flush());
    for (let kind of ["bookmarks", "history", "folders"]) {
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
  // be read, or it is damaged and no copy of it could be made (see SafeFile).
  async _read(kind) {
    let found = await SafeFile.read(this._path(kind + ".json"), (data, lost) => {
      if (!Array.isArray(data)) {
        throw new Error("not a list");
      }
      if (kind === "folders") {
        return [...new Set(data.filter(it => (typeof it === "string" && !!it) || (lost(), false)))];
      }
      return data.filter(it => typeof it?.url === "string" || (lost(), false));
    });
    return found.unsafe ? null : found.value || []; // no file: the first run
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
            if (kind === "history") {
              saved = saved.filter(it => !this._removals.some(match => match(it)));
              this._removals = [];
            }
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
      if (name === kind + ".json.tmp" || name.startsWith(kind + ".json.broken-") || name.startsWith(kind + ".json.unread-")) {
        await IOUtils.remove(file).catch(e => (failed = e));
      }
    }
    if (failed) {
      throw failed;
    }
  },

  // A timer already waiting is left alone: restarting it on every change would
  // put the write off for as long as pages keep being visited.
  _save(kind, delay = kind === "history" && this.history.length > BIG_HISTORY ? BIG_SAVE_MS : SAVE_MS) {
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
      this._keepFolders();
      this.bookmarks.splice(i, 1);
    } else {
      this.bookmarks.unshift({ title: title || url, url, folder: "" });
      Services.wm.getMostRecentWindow("coldfox:main")?.sfx?.("bookmark");
    }
    this._save("bookmarks");
    return i < 0;
  },

  removeBookmark(url) {
    this._keepFolders();
    this.bookmarks = this.bookmarks.filter(b => b.url !== url);
    this._save("bookmarks");
  },

  // ---- folders ----
  // A bookmark names its folder; "" is outside any folder. folders.json only adds the
  // order of the folders and remembers the empty ones.
  folderOf(bookmark) {
    return typeof bookmark.folder === "string" ? bookmark.folder : "";
  },

  // The saved order, then folders only the bookmarks know (imported ones, for example).
  folderNames() {
    let names = new Set(this.folders);
    for (let b of this.bookmarks) {
      names.add(this.folderOf(b));
    }
    names.delete("");
    return [...names];
  },

  // Written down before a change, so a folder does not vanish with its last bookmark.
  _keepFolders() {
    let names = this.folderNames();
    if (names.length !== this.folders.length) {
      this.folders = names;
      this._save("folders");
    }
  },

  // False when the name is empty or taken.
  createFolder(name) {
    name = name.trim();
    if (!name || this.folderNames().includes(name)) {
      return false;
    }
    this._keepFolders();
    this.folders.push(name);
    this._save("folders");
    return true;
  },

  renameFolder(from, to) {
    to = to.trim();
    let names = this.folderNames();
    if (!to || !names.includes(from) || (to !== from && names.includes(to))) {
      return false;
    }
    this._keepFolders();
    this.folders[this.folders.indexOf(from)] = to;
    for (let b of this.bookmarks) {
      if (this.folderOf(b) === from) {
        b.folder = to;
      }
    }
    this._save("folders");
    this._save("bookmarks");
    return true;
  },

  // The bookmarks in it are not removed: they move out of it. Returns how many did.
  deleteFolder(name) {
    this._keepFolders();
    this.folders = this.folders.filter(n => n !== name);
    let moved = 0;
    for (let b of this.bookmarks) {
      if (name && this.folderOf(b) === name) {
        b.folder = "";
        moved++;
      }
    }
    this._save("folders");
    this._save("bookmarks");
    return moved;
  },

  // Puts a folder in front of another one, or last when `before` is null.
  moveFolder(name, before) {
    this._keepFolders();
    let from = this.folders.indexOf(name);
    if (from < 0 || name === before) {
      return;
    }
    this.folders.splice(from, 1);
    let to = this.folders.indexOf(before);
    this.folders.splice(to < 0 ? this.folders.length : to, 0, name);
    this._save("folders");
  },

  // Puts a bookmark into a folder ("" for none), in front of the bookmark with the
  // address `before`, or last when that is null.
  moveBookmark(url, folder, before) {
    let i = this.bookmarks.findIndex(b => b.url === url);
    // Another window may have removed the bookmark or the folder meanwhile.
    if (i < 0 || url === before || (folder && !this.folderNames().includes(folder))) {
      return false;
    }
    this._keepFolders();
    let [item] = this.bookmarks.splice(i, 1);
    item.folder = folder;
    let to = this.bookmarks.findIndex(b => b.url === before);
    this.bookmarks.splice(to < 0 ? this.bookmarks.length : to, 0, item);
    this._save("bookmarks");
    return true;
  },

  clearHistory() {
    this.history = [];
    this._removals = [];
    clearTimeout(this._timers.get("history"));
    this._timers.delete("history"); // a long save delay must not put this off
    this._unread.delete("history"); // what is saved has to go, read or not
    this._purge.add("history");
    this._save("history");
  },

  recordVisit(url, title) {
    if (!/^https?:/i.test(url) || url.length > URL_MAX) {
      return;
    }
    let i = this.history.findIndex(h => h.url === url);
    let visit = i >= 0 ? this.history.splice(i, 1)[0] : { url };
    visit.title = this.cutTitle(title || visit.title || url);
    let now = Date.now();
    if (i < 0) {
      visit.visits = 1;
    } else if (now - (visit.time || 0) >= REVISIT_MS) {
      visit.visits = (visit.visits || 1) + 1;
    }
    visit.time = now;
    this.history.unshift(visit);
    if (this.history.length > HISTORY_MAX) {
      this.history.length = HISTORY_MAX;
    }
    this._save("history");
  },

  cutTitle(title) {
    return title.slice(0, TITLE_MAX);
  },

  // The visits whose title or address holds every word typed, newest first.
  findHistory(query) {
    let words = terms(query);
    if (!words.length) {
      return this.history.slice();
    }
    return this.history.filter(it => {
      let { name, address } = textOf(it);
      return words.every(word => name.includes(word) || address.includes(word));
    });
  },

  // The site of an address, as history is deleted by it: "" for none.
  siteOf(url) {
    try {
      return new URL(url).hostname.replace(/^www\./, "");
    } catch (e) {
      return "";
    }
  },

  // True for an address on this site or on a part of it (mail.example.com of example.com).
  onSite(url, site) {
    let host = this.siteOf(url);
    return !!site && (host === site || host.endsWith("." + site));
  },

  // Removes the visits `match` says yes to, and returns them. Written at once, and the
  // copies put aside of the file go too: they hold what was just deleted.
  removeHistory(match) {
    let removed = [];
    this.history = this.history.filter(it => !match(it) || (removed.push(it), false));
    let unread = this._unread.has("history");
    if (unread) {
      this._removals.push(match); // and from what is saved, once it can be read
    }
    if (removed.length || unread) {
      this._purge.add("history");
      this._write("history");
    }
    return removed;
  },

  // Merge imported entries, skipping addresses we already have.
  merge(kind, items) {
    let added = this._add(kind, items);
    this._save(kind);
    return added;
  },

  _add(kind, items) {
    if (kind === "folders") {
      let fresh = items.filter(name => !this.folders.includes(name));
      this.folders.push(...fresh);
      return fresh.length;
    }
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
      this.history.length = Math.min(this.history.length, HISTORY_MAX);
    }
    return added;
  },

  // What the address bar suggests: open tabs, bookmarks and history, one row for each
  // address, the best first. open: the tabs of the windows, { title, url }, the one used
  // last first; each comes back as the `tab` of its row.
  search(query, limit = 6, open = []) {
    let words = terms(query);
    if (!words.length) {
      return [];
    }
    const first = list => {
      let map = new Map();
      for (let it of list) {
        if (it.url && !map.has(it.url)) {
          map.set(it.url, it);
        }
      }
      return map;
    };
    let tabs = first(open), marks = first(this.bookmarks);
    let fits = new Map(); // url -> how well it fits, by its best title
    const rate = it => {
      let score = it.url ? fit(words, it) : 0;
      if (score > (fits.get(it.url) || 0)) {
        fits.set(it.url, score);
      }
    };
    for (let list of [tabs, marks]) {
      list.forEach(rate);
    }
    this.history.forEach(rate);
    let visits = new Map(); // of the pages that fit: the newest first
    for (let it of this.history) {
      if (fits.has(it.url) && !visits.has(it.url)) {
        visits.set(it.url, it);
      }
    }
    let now = Date.now();
    let best = []; // sorted, never longer than the limit
    for (let [url, match] of fits) {
      let tab = tabs.get(url), mark = marks.get(url), visit = visits.get(url);
      let score = 2 * match + habit(visit, now) + (mark ? 5 : 0) + (tab ? 8 : 0);
      // ties stay as they were: tabs, bookmarks, the newest
      if (best.length === limit && score <= best[limit - 1].score) {
        continue;
      }
      let at = best.findIndex(row => row.score < score);
      let kind = tab ? "tab" : mark ? "bookmark" : "history";
      best.splice(at < 0 ? best.length : at, 0, { kind, title: (tab || mark || visit).title || url, url, tab, score });
      best.length = Math.min(best.length, limit);
    }
    return best.map(({ score, ...it }) => it);
  },

  // The entries of a list ({ title, url }) that fit what was typed, the best first and
  // otherwise in the order they came. All of them when nothing was typed.
  matching(query, list) {
    let words = terms(query);
    if (!words.length) {
      return [...list];
    }
    return list.map(it => [fit(words, it), it])
      .filter(([score]) => score)
      .sort((a, b) => b[0] - a[0])
      .map(([, it]) => it);
  },
};

/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

const { Sqlite } = ChromeUtils.importESModule("resource://gre/modules/Sqlite.sys.mjs");

// Imports bookmarks and history from other browsers installed on this PC, and cookies
// from Firefox-based ones. Saved passwords are intentionally not imported.
const ColdFoxImport = {
  // Chromium-based browsers: profiles are "Default" and "Profile N" folders.
  CHROMIUM_ROOTS: [
    ["Google Chrome", "local", ["Google", "Chrome", "User Data"]],
    ["Microsoft Edge", "local", ["Microsoft", "Edge", "User Data"]],
    ["Brave", "local", ["BraveSoftware", "Brave-Browser", "User Data"]],
    ["Vivaldi", "local", ["Vivaldi", "User Data"]],
    ["Chromium", "local", ["Chromium", "User Data"]],
    ["Chrome Beta", "local", ["Google", "Chrome Beta", "User Data"]],
    ["Chrome Canary", "local", ["Google", "Chrome SxS", "User Data"]],
    ["Edge Beta", "local", ["Microsoft", "Edge Beta", "User Data"]],
    ["Edge Dev", "local", ["Microsoft", "Edge Dev", "User Data"]],
    ["Brave Beta", "local", ["BraveSoftware", "Brave-Browser-Beta", "User Data"]],
    ["Brave Nightly", "local", ["BraveSoftware", "Brave-Browser-Nightly", "User Data"]],
    ["Yandex Browser", "local", ["Yandex", "YandexBrowser", "User Data"]],
    ["Thorium", "local", ["Thorium", "User Data"]],
    ["Iridium", "local", ["Iridium", "User Data"]],
    ["Slimjet", "local", ["Slimjet", "User Data"]],
    ["CentBrowser", "local", ["CentBrowser", "User Data"]],
    ["Epic Privacy Browser", "local", ["Epic Privacy Browser", "User Data"]],
    ["Comodo Dragon", "local", ["Comodo", "Dragon", "User Data"]],
    ["Sidekick", "local", ["Sidekick", "User Data"]],
    ["Wavebox", "local", ["WaveboxApp", "User Data"]],
    ["Whale", "local", ["Naver", "Naver Whale", "User Data"]],
    ["Avast Secure Browser", "local", ["AVAST Software", "Browser", "User Data"]],
  ],

  // Opera keeps a single profile directly in its folder.
  OPERA_DIRS: [
    ["Opera", ["Opera Software", "Opera Stable"]],
    ["Opera GX", ["Opera Software", "Opera GX Stable"]],
    ["Opera Developer", ["Opera Software", "Opera Developer"]],
    ["Opera Neon", ["Opera Software", "Opera Neon", "User Data"]],
  ],

  // Firefox and its forks (Zen, Waterfox, LibreWolf, Floorp): <root>\Profiles\<id>.<name>
  FIREFOX_ROOTS: [
    ["Firefox", ["Mozilla", "Firefox", "Profiles"]],
    ["Zen", ["zen", "Profiles"]],
    ["Waterfox", ["Waterfox", "Profiles"]],
    ["LibreWolf", ["librewolf", "Profiles"]],
    ["Floorp", ["Floorp", "Profiles"]],
    ["Mullvad Browser", ["Mullvad", "MullvadBrowser", "Profiles"]],
    ["Pale Moon", ["Moonchild Productions", "Pale Moon", "Profiles"]],
    ["Basilisk", ["Moonchild Productions", "Basilisk", "Profiles"]],
    ["SeaMonkey", ["Mozilla", "SeaMonkey", "Profiles"]],
    ["Firefox Developer Edition", ["Mozilla", "Firefox Developer Edition", "Profiles"]],
    ["Tor Browser", ["TorBrowser", "Data", "Browser", "profile.default"]],
  ],

  async _children(dir) {
    try {
      return await IOUtils.getChildren(dir);
    } catch (e) {
      return [];
    }
  },

  // Returns [{ id, label, kind, path }] for every profile we can read.
  async detect() {
    let found = [];
    let local = Services.dirsvc.get("LocalAppData", Ci.nsIFile).path;
    let roaming = Services.dirsvc.get("AppData", Ci.nsIFile).path;
    for (let [name, where, parts] of this.CHROMIUM_ROOTS) {
      let root = PathUtils.join(where === "local" ? local : roaming, ...parts);
      for (let p of await this._children(root)) {
        let base = PathUtils.filename(p);
        if (base !== "Default" && !/^Profile \d+$/.test(base)) {
          continue;
        }
        if (await IOUtils.exists(PathUtils.join(p, "Bookmarks")) || await IOUtils.exists(PathUtils.join(p, "History"))) {
          found.push({ id: name + "|" + base, label: name + " (" + base + ")", kind: "chromium", path: p });
        }
      }
    }
    // Arc ships as a Store package with a random suffix.
    for (let pkg of await this._children(PathUtils.join(local, "Packages"))) {
      if (!PathUtils.filename(pkg).startsWith("TheBrowserCompany.Arc")) {
        continue;
      }
      let root = PathUtils.join(pkg, "LocalCache", "Local", "Arc", "User Data");
      for (let p of await this._children(root)) {
        let base = PathUtils.filename(p);
        if ((base === "Default" || /^Profile \d+$/.test(base)) && await IOUtils.exists(PathUtils.join(p, "History"))) {
          found.push({ id: "Arc|" + base, label: "Arc (" + base + ")", kind: "chromium", path: p });
        }
      }
    }
    for (let [name, parts] of this.OPERA_DIRS) {
      let p = PathUtils.join(roaming, ...parts);
      if (await IOUtils.exists(PathUtils.join(p, "Bookmarks")) || await IOUtils.exists(PathUtils.join(p, "History"))) {
        found.push({ id: name, label: name, kind: "chromium", path: p });
      }
    }
    for (let [name, parts] of this.FIREFOX_ROOTS) {
      let root = PathUtils.join(roaming, ...parts);
      let candidates = await this._children(root);
      if (await IOUtils.exists(PathUtils.join(root, "places.sqlite"))) {
        candidates = [root];
      }
      for (let p of candidates) {
        if (await IOUtils.exists(PathUtils.join(p, "places.sqlite"))) {
          let profile = PathUtils.filename(p).replace(/^[a-z0-9]+\./, "");
          found.push({ id: name + "|" + PathUtils.filename(p), label: p === PathUtils.join(roaming, ...parts) ? name : name + " (" + profile + ")", kind: "firefox", path: p });
        }
      }
    }
    return found;
  },

  async _query(file, sql, map) {
    let tmpDir = PathUtils.join(PathUtils.tempDir, "coldfox-import");
    await IOUtils.makeDirectory(tmpDir, { ignoreExisting: true });
    let copy = PathUtils.join(tmpDir, PathUtils.filename(file) + "." + Date.now());
    await IOUtils.copy(file, copy);
    // Firefox keeps recent data in a write-ahead log next to the database.
    if (await IOUtils.exists(file + "-wal")) {
      await IOUtils.copy(file + "-wal", copy + "-wal");
    }
    let conn = await Sqlite.openConnection({ path: copy });
    try {
      let rows = await conn.execute(sql);
      return rows.map(map);
    } finally {
      await conn.close();
      for (let f of [copy, copy + "-wal", copy + "-shm"]) {
        IOUtils.remove(f, { ignoreAbsent: true }).catch(() => {});
      }
    }
  },

  // Firefox ESR, Tor Browser and older forks store cookie expiry in seconds, newer ones in
  // milliseconds. This line is year 33000 as seconds and 2001 as milliseconds.
  _cookieExpiry(value) {
    return value < 1000000000000 ? value * 1000 : value;
  },

  // Copies login cookies (Google etc.) from Firefox-family browsers, so you stay signed in.
  // Chromium browsers encrypt theirs with a Windows-bound key, so those are skipped.
  async _cookies(dir) {
    let rows = await this._query(
      PathUtils.join(dir, "cookies.sqlite"),
      "SELECT name, value, host, path, expiry, isSecure, isHttpOnly, sameSite, schemeMap FROM moz_cookies WHERE originAttributes = ''",
      r => ({
        name: r.getResultByName("name"), value: r.getResultByName("value"), host: r.getResultByName("host"),
        path: r.getResultByName("path"), expiry: this._cookieExpiry(r.getResultByName("expiry")), secure: !!r.getResultByName("isSecure"),
        httpOnly: !!r.getResultByName("isHttpOnly"), sameSite: r.getResultByName("sameSite"), scheme: r.getResultByName("schemeMap"),
      })
    );
    let n = 0;
    // The cookie service refuses a lifetime over 400 days, and SameSite=None without Secure.
    let latest = Date.now() + 399 * 86400000;
    for (let c of rows.filter(c => c.expiry > Date.now())) {
      try {
        let sameSite = !c.secure && c.sameSite === Ci.nsICookie.SAMESITE_NONE ? Ci.nsICookie.SAMESITE_UNSET : c.sameSite;
        let check = Services.cookies.add(c.host, c.path, c.name, c.value, c.secure, c.httpOnly, false, Math.min(c.expiry, latest), {}, sameSite, c.scheme || 2);
        // A refused cookie is reported in the result, not thrown.
        n += check?.result ? 0 : 1;
      } catch (e) {
        // skip cookies the cookie service rejects
      }
    }
    return n;
  },

  _flattenChromium(node, folder, out) {
    if (!node) {
      return;
    }
    if (node.type === "url" && /^https?:/i.test(node.url)) {
      out.push({ title: node.name || node.url, url: node.url, folder });
    }
    for (let c of node.children || []) {
      this._flattenChromium(c, node.type === "folder" ? node.name : folder, out);
    }
  },

  // source: an entry from detect(). Returns { bookmarks, history } counts added.
  async run(source) {
    let bm = [];
    let hist = [];
    let errors = [];
    if (source.kind === "chromium") {
      try {
        let file = PathUtils.join(source.path, "Bookmarks");
        let json = (await IOUtils.exists(file)) ? await IOUtils.readJSON(file) : {};
        for (let root of Object.values(json.roots || {})) {
          this._flattenChromium(root, "", bm);
        }
      } catch (e) {
        errors.push("bookmarks: " + e);
      }
      try {
        // Chromium stores time as microseconds since 1601-01-01.
        hist = await this._query(
          PathUtils.join(source.path, "History"),
          "SELECT url, title, last_visit_time AS t, visit_count AS n FROM urls WHERE substr(url, 1, 4) = 'http' ORDER BY last_visit_time DESC LIMIT 3000",
          r => ({
            url: r.getResultByName("url"),
            title: r.getResultByName("title"),
            time: Math.round(r.getResultByName("t") / 1000 - 11644473600000),
            visits: r.getResultByName("n"),
          })
        );
      } catch (e) {
        errors.push("history: " + e);
      }
    } else {
      let db = PathUtils.join(source.path, "places.sqlite");
      try {
        bm = await this._query(
          db,
          "SELECT b.title AS title, p.url AS url FROM moz_bookmarks b JOIN moz_places p ON b.fk = p.id WHERE b.type = 1 AND substr(p.url, 1, 4) = 'http'",
          r => ({ title: r.getResultByName("title") || r.getResultByName("url"), url: r.getResultByName("url"), folder: "" })
        );
        hist = await this._query(
          db,
          "SELECT url, title, last_visit_date AS t, visit_count AS n FROM moz_places WHERE visit_count > 0 AND substr(url, 1, 4) = 'http' ORDER BY last_visit_date DESC LIMIT 3000",
          r => ({ url: r.getResultByName("url"), title: r.getResultByName("title"), time: Math.round(r.getResultByName("t") / 1000), visits: r.getResultByName("n") })
        );
      } catch (e) {
        errors.push("firefox: " + e);
      }
    }
    let cookies = 0;
    if (source.kind === "firefox") {
      try {
        cookies = await this._cookies(source.path);
      } catch (e) {
        errors.push("cookies: " + e);
      }
    }
    return {
      cookies,
      bookmarks: ColdFoxStore.merge("bookmarks", bm),
      history: ColdFoxStore.merge("history", hist),
      errors,
    };
  },
};

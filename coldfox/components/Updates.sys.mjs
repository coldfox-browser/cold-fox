/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Cold Fox's own version, and the "new version" notice: at most once a day GitHub is asked
// which release is the latest. Nothing is downloaded or installed.

const { setTimeout, setInterval, clearTimeout } = ChromeUtils.importESModule("resource://gre/modules/Timer.sys.mjs");

// One number per release, apart from the engine's. The release on GitHub is tagged "v" and
// this number, and installer/Cargo.toml carries the same one (a test compares them).
export const VERSION = "0.2.0";

const PREF_CHECK = "coldfox.update.check";
const PREF_ASKED = "coldfox.update.asked"; // when GitHub was last asked, in seconds
const PREF_LATEST = "coldfox.update.latest"; // the newest release it has named
const API = "https://api.github.com/repos/coldfox-browser/cold-fox/releases/latest";
const DAY = 86400;

// Is version a newer than version b? Both are numbers with dots between them.
export function isNewer(a, b) {
  let x = a.split(".");
  let y = b.split(".");
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    let difference = (Number(x[i]) || 0) - (Number(y[i]) || 0);
    if (difference) {
      return difference > 0;
    }
  }
  return false;
}

export const ColdFoxUpdates = {
  version: VERSION,
  // Where the button leads: a fixed address, never one taken from the answer.
  page: "https://github.com/coldfox-browser/cold-fox/releases/latest",
  _started: false,
  _asking: null,

  get enabled() {
    return Services.prefs.getBoolPref(PREF_CHECK, true);
  },

  // The newest release GitHub has named, or "" before it ever answered.
  get latest() {
    return Services.prefs.getStringPref(PREF_LATEST, "");
  },

  // The released version newer than this one, or "".
  get newer() {
    let latest = this.latest;
    return this.enabled && latest && isNewer(latest, VERSION) ? latest : "";
  },

  // Once for the whole program. The hourly look only asks when a day has passed.
  start() {
    if (!this._started) {
      this._started = true;
      setTimeout(() => this.check(), 60000);
      setInterval(() => this.check(), 3600000);
    }
  },

  check() {
    return (this._asking ||= this._ask().finally(() => (this._asking = null)));
  },

  async _ask() {
    let now = Math.floor(Date.now() / 1000);
    let asked = Services.prefs.getIntPref(PREF_ASKED, 0);
    // a time in the future means the clock was wrong then
    if (!this.enabled || (asked <= now && now - asked < DAY)) {
      return;
    }
    Services.prefs.setIntPref(PREF_ASKED, now); // before asking: a failed try counts too
    // not AbortSignal.timeout(): it needs a window, and a system module has none
    let abort = new AbortController();
    let timer = setTimeout(() => abort.abort(), 30000);
    try {
      let res = await fetch(API, {
        credentials: "omit",
        cache: "no-store",
        headers: { Accept: "application/vnd.github+json" },
        signal: abort.signal,
      });
      if (!res.ok) {
        throw new Error("HTTP " + res.status);
      }
      let version = /^v?(\d{1,6}(\.\d{1,6}){1,3})$/.exec((await res.json()).tag_name)?.[1];
      if (version) {
        Services.prefs.setStringPref(PREF_LATEST, version);
      }
    } catch (e) {
      console.warn("Cold Fox: could not check for a new version: " + e.message);
    } finally {
      clearTimeout(timer);
    }
  },
};

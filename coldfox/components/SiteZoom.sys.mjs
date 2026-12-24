/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// The zoom chosen for each site, in percent, shared by all windows and kept in the
// profile's zoom.json. Private windows only read it (see zoom.js).
//
// Every change is announced as "coldfox-zoom", so open tabs of that site follow.

const { SafeFile } = ChromeUtils.importESModule("resource:///modules/SafeFile.sys.mjs");

export const MIN_ZOOM = 30;
export const MAX_ZOOM = 500;
const LIMIT = 1000; // the oldest choice goes first

const sites = new Map(); // host -> percent
let loading = null;

const path = () => PathUtils.join(PathUtils.profileDir, "zoom.json");

function check(data, lost) {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("not a list of sites");
  }
  let all = Object.entries(data);
  let good = all.filter(([site, percent]) => site && Number.isInteger(percent) && percent >= MIN_ZOOM && percent <= MAX_ZOOM);
  if (good.length < all.length) {
    lost();
  }
  return good;
}

function changed() {
  Services.obs.notifyObservers(null, "coldfox-zoom");
}

export const SiteZoom = {
  load() {
    return (loading ||= this._load());
  },

  async _load() {
    let found = await SafeFile.read(path(), check);
    if (found.unreadable) {
      loading = null; // the next window asks again
      return;
    }
    for (let [site, percent] of found.value || []) {
      if (!sites.has(site)) {
        sites.set(site, percent);
      }
    }
  },

  get count() {
    return sites.size;
  },

  get(site) {
    return sites.get(site) ?? null;
  },

  // percent null: the site goes back to the default.
  set(site, percent) {
    if ((sites.get(site) ?? null) !== percent) {
      sites.delete(site);
      if (percent !== null) {
        sites.set(site, percent);
      }
      while (sites.size > LIMIT) {
        sites.delete(sites.keys().next().value);
      }
      SafeFile.write(path(), JSON.stringify(Object.fromEntries(sites)), check).catch(console.error);
    }
    changed();
  },

  // "Clear browsing data": the list names sites you visited, and so do copies of it.
  clear() {
    sites.clear();
    SafeFile.discard(path(), "{}").catch(console.error);
    changed();
  },
};

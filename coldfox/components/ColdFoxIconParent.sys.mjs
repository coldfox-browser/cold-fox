/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Keeps the icons sent by ColdFoxIconChild: one per site, in a JSON file in the
// profile. (The engine's own icon store only accepts pages found in its history
// database, which Cold Fox does not fill.)

const { SafeFile } = ChromeUtils.importESModule("resource:///modules/SafeFile.sys.mjs");

const MAX_SITES = 200;
const MAX_CHARS = 180 * 1024; // a 128 KB image as a data: URL

// The [origin, icon] pairs of the saved file that can be used.
function checkIcons(data, lost) {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("not a list of sites");
  }
  return Object.entries(data).filter(([, icon]) =>
    (typeof icon === "string" && icon.startsWith("data:image/")) || (lost(), false));
}

export const IconStore = {
  _map: null, // Promise of Map: origin -> data: URL, or of null while the file is held

  _path() {
    return PathUtils.join(PathUtils.profileDir, "site-icons.json");
  },

  _load() {
    this._map ??= SafeFile.read(this._path(), checkIcons).then(found => {
      if (found.unreadable) {
        this._map = null; // asked again next time, and not written over meanwhile
        return null;
      }
      return new Map(found.value || []);
    });
    return this._map;
  },

  async get(url) {
    return (await this._load())?.get(new URL(url).origin);
  },

  async set(origin, data) {
    let map = await this._load();
    if (!map || map.get(origin) === data) {
      return; // held: the icon comes again with the next visit
    }
    // Newest last, so the oldest sites are the ones dropped.
    map.delete(origin);
    map.set(origin, data);
    while (map.size > MAX_SITES) {
      map.delete(map.keys().next().value);
    }
    await SafeFile.write(this._path(), JSON.stringify(Object.fromEntries(map)), checkIcons);
  },

  // The icons of sites that were deleted from history.
  async remove(origins) {
    let map = await this._load();
    if (!map) {
      return;
    }
    let had = false;
    for (let origin of origins) {
      had = map.delete(origin) || had;
    }
    if (had) {
      await SafeFile.discard(this._path(), JSON.stringify(Object.fromEntries(map)));
    }
  },

  async clear() {
    let map = (await this._load()) || new Map();
    map.clear();
    this._map = Promise.resolve(map);
    await SafeFile.discard(this._path(), "{}");
  },
};

export class ColdFoxIconParent extends JSWindowActorParent {
  async receiveMessage({ data: { data } }) {
    let page = this.manager.documentURI;
    if (!page || !/^https?$/.test(page.scheme) || this.browsingContext.usePrivateBrowsing ||
        !data.startsWith("data:image/") || data.length > MAX_CHARS) {
      return;
    }
    await IconStore.set(new URL(page.spec).origin, data);
  }
}

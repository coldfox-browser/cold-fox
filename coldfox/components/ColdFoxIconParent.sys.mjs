/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Keeps the icons sent by ColdFoxIconChild: one per site, in a JSON file in the
// profile. (The engine's own icon store only accepts pages found in its history
// database, which Cold Fox does not fill.)

const MAX_SITES = 200;
const MAX_CHARS = 180 * 1024; // a 128 KB image as a data: URL

export const IconStore = {
  _map: null, // Promise of Map: origin -> data: URL

  _path() {
    return PathUtils.join(PathUtils.profileDir, "site-icons.json");
  },

  _load() {
    this._map ??= IOUtils.readJSON(this._path())
      .then(data => new Map(Object.entries(data)))
      .catch(() => new Map()); // nothing saved yet, or unreadable
    return this._map;
  },

  _write(map) {
    return IOUtils.writeJSON(this._path(), Object.fromEntries(map), { tmpPath: this._path() + ".tmp" });
  },

  async get(url) {
    return (await this._load()).get(new URL(url).origin);
  },

  async set(origin, data) {
    let map = await this._load();
    if (map.get(origin) === data) {
      return;
    }
    // Newest last, so the oldest sites are the ones dropped.
    map.delete(origin);
    map.set(origin, data);
    while (map.size > MAX_SITES) {
      map.delete(map.keys().next().value);
    }
    await this._write(map);
  },

  async clear() {
    let map = await this._load();
    map.clear();
    await this._write(map);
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

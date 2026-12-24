/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Cold Fox's JSON files in the profile. A file is only written over once what is
// in it has been read, or copied aside:
//   name.json.broken-<time>  it was damaged, or held things that were left out
//   name.json.unread-<time>  it could not be read earlier, so it was never shown
// Writes go through name.json.tmp, so a crash half way leaves the old file whole.
//
// `check(data, lost)` returns what of the parsed file can be used. It calls lost()
// when it leaves something out, and throws when nothing in it makes sense.

const known = new Set(); // paths that may be written straight away
const unread = new Set(); // paths that could not be read
const latest = new Map(); // path -> the text to write
const jobs = new Map(); // path -> the write that is waiting for a look at the file

// { missing }, { unreadable }, or { value, lost }.
async function look(path, check) {
  let bytes;
  try {
    if (!(await IOUtils.exists(path))) {
      return { missing: true, value: null };
    }
    bytes = await IOUtils.read(path);
  } catch (e) {
    console.error("ColdFox: could not read " + path, e);
    return { unreadable: true, value: null };
  }
  let lost = false;
  try {
    let value = check(JSON.parse(new TextDecoder().decode(bytes)), () => (lost = true));
    if (lost) {
      console.error("ColdFox: parts of " + path + " are damaged");
    }
    return { value, lost };
  } catch (e) {
    console.error("ColdFox: damaged " + path, e);
    return { value: null, lost: true };
  }
}

const keep = (path, why) => IOUtils.copy(path, path + why + Date.now());

const put = path => IOUtils.writeUTF8(path, latest.get(path), { tmpPath: path + ".tmp", flush: true });

// Before the first write: throws when writing would lose what nobody has seen.
async function guard(path, check) {
  let found = await look(path, check);
  if (found.unreadable) {
    unread.add(path);
    throw new Error("ColdFox: not saving over unread " + path);
  }
  if (!found.missing && (found.lost || unread.has(path))) {
    await keep(path, found.lost ? ".broken-" : ".unread-");
  }
  unread.delete(path);
  known.add(path);
}

export const SafeFile = {
  // { value } (null: no file, or nothing usable in it). unreadable: another program
  // holds it, ask again later. unsafe: it must not be written over now.
  async read(path, check) {
    let found = await look(path, check);
    if (found.unreadable) {
      known.delete(path);
      unread.add(path);
      return { value: null, unreadable: true, unsafe: true };
    }
    if (found.lost) {
      try {
        await keep(path, ".broken-");
      } catch (e) {
        console.error(e);
        known.delete(path); // the copy is tried again before anything is written
        return { value: found.value, unsafe: true };
      }
    }
    unread.delete(path);
    known.add(path);
    return { value: found.value };
  },

  // Rejects when the file cannot be written, or must not be yet: try again later.
  write(path, text, check) {
    latest.set(path, text);
    if (known.has(path)) {
      return put(path); // at once: the browser may be closing
    }
    let job = jobs.get(path);
    if (!job) {
      job = guard(path, check).then(() => put(path)).finally(() => jobs.delete(path));
      jobs.set(path, job);
    }
    return job;
  },

  // For data the person asked to have removed: written over without a look, and
  // the copies go too.
  async discard(path, text) {
    latest.set(path, text);
    unread.delete(path);
    known.add(path);
    await this.removeCopies(path);
    await put(path);
  },

  // The copies put aside hold what the file held. What the file holds now is not put
  // aside afterwards either: the next write goes over it without a look.
  async removeCopies(path) {
    // a first write that is under way may be making a copy: that one has to go too
    await jobs.get(path)?.catch(() => {}); // its own caller reports the failure
    unread.delete(path);
    known.add(path);
    let name = PathUtils.filename(path);
    for (let file of await IOUtils.getChildren(PathUtils.profileDir)) {
      let other = PathUtils.filename(file);
      if (other.startsWith(name + ".broken-") || other.startsWith(name + ".unread-") || other === name + ".tmp") {
        await IOUtils.remove(file).catch(console.error);
      }
    }
  },
};

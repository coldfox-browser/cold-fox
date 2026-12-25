/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

const { AppConstants } = ChromeUtils.importESModule("resource://gre/modules/AppConstants.sys.mjs");

// Registers Cold Fox with Windows (per-user, no admin needed) so it shows up in
// Settings > Default apps. Windows itself requires the user to confirm the
// choice, so after registering we open that page.
const ColdFoxDefault = {
  HTML: "ColdFoxHTML",
  URL: "ColdFoxURL",
  CLIENT: "Software\\Clients\\StartMenuInternet\\ColdFox",

  get available() {
    return AppConstants.platform === "win";
  },

  _write(path, values) {
    let key = Cc["@mozilla.org/windows-registry-key;1"].createInstance(Ci.nsIWindowsRegKey);
    key.create(Ci.nsIWindowsRegKey.ROOT_KEY_CURRENT_USER, path, Ci.nsIWindowsRegKey.ACCESS_ALL);
    for (let [name, value] of Object.entries(values)) {
      key.writeStringValue(name, value);
    }
    key.close();
  },

  _read(path, name) {
    let key = Cc["@mozilla.org/windows-registry-key;1"].createInstance(Ci.nsIWindowsRegKey);
    try {
      key.open(Ci.nsIWindowsRegKey.ROOT_KEY_CURRENT_USER, path, Ci.nsIWindowsRegKey.ACCESS_READ);
      return key.readStringValue(name);
    } catch (e) {
      return null;
    } finally {
      key.close();
    }
  },

  isDefault() {
    if (!this.available) {
      return false;
    }
    let choice = this._read("Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\https\\UserChoice", "ProgId");
    return choice === this.URL;
  },

  // -osint: Windows pastes the address into this line, so the engine accepts nothing
  // else after it, even if a crafted link tries to smuggle in more options.
  _command(exe) {
    return '"' + exe + '" -osint -url "%1"';
  },

  // Registrations made before -osint keep the old line until it is rewritten. Only ours,
  // and only where it starts this install.
  upgrade() {
    if (!this.available) {
      return;
    }
    let exe = Services.dirsvc.get("XREExeF", Ci.nsIFile).path;
    let old = ('"' + exe + '" "%1"').toLowerCase();
    for (let id of [this.HTML, this.URL]) {
      let path = "Software\\Classes\\" + id + "\\shell\\open\\command";
      if (this._read(path, "")?.toLowerCase() === old) {
        this._write(path, { "": this._command(exe) });
      }
    }
  },

  register() {
    let exe = Services.dirsvc.get("XREExeF", Ci.nsIFile).path;
    let cmd = this._command(exe);
    for (let [id, desc] of [[this.HTML, "Cold Fox HTML Document"], [this.URL, "Cold Fox URL"]]) {
      let base = "Software\\Classes\\" + id;
      this._write(base, { "": desc });
      this._write(base + "\\DefaultIcon", { "": exe + ",0" });
      this._write(base + "\\shell\\open\\command", { "": cmd });
    }
    this._write("Software\\Classes\\" + this.URL, { "URL Protocol": "" });
    this._write(this.CLIENT, { "": "Cold Fox" });
    this._write(this.CLIENT + "\\DefaultIcon", { "": exe + ",0" });
    this._write(this.CLIENT + "\\shell\\open\\command", { "": '"' + exe + '"' });
    let cap = this.CLIENT + "\\Capabilities";
    this._write(cap, {
      ApplicationName: "Cold Fox",
      ApplicationIcon: exe + ",0", // the picture next to the name in Windows Settings
      ApplicationDescription: tr("Light on memory, quick to start."),
    });
    this._write(cap + "\\URLAssociations", { http: this.URL, https: this.URL });
    this._write(cap + "\\FileAssociations", { ".htm": this.HTML, ".html": this.HTML, ".xhtml": this.HTML });
    this._write("Software\\RegisteredApplications", { "Cold Fox": cap });
  },

  openWindowsSettings() {
    // explorer.exe opens the Settings page directly, without the "open external link" prompt.
    try {
      let file = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
      file.initWithPath(Services.env.get("SystemRoot") + "\\explorer.exe");
      let proc = Cc["@mozilla.org/process/util;1"].createInstance(Ci.nsIProcess);
      proc.init(file);
      proc.runw(false, ["ms-settings:defaultapps"], 1);
    } catch (e) {
      console.error("openWindowsSettings", e);
    }
  },
};

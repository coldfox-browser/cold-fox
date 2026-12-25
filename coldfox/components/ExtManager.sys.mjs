/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Cold Fox extension manager: install (file or addons.mozilla.org page),
// enable/disable/remove, and a memory limit per extension. Extensions that grow
// past the limit are switched off, so one extension cannot eat the browser.

const { AddonManager } = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");

const { setInterval, setTimeout, clearTimeout } = ChromeUtils.importESModule("resource://gre/modules/Timer.sys.mjs");

const PREF_LIMIT = "coldfox.ext.limitMB";
const AMO_PAGE = /^https:\/\/addons\.mozilla\.org\/(?:[\w-]+\/)?(?:firefox\/)?addon\/([^/?#]+)/i;

const PERMISSION_TEXT = {
  tabs: "See which tabs are open",
  history: "Read your browsing history",
  bookmarks: "Read and change bookmarks",
  downloads: "Download files",
  cookies: "Read and change cookies",
  webRequest: "Watch and change network requests",
  webRequestBlocking: "Block or change network requests",
  clipboardWrite: "Copy to the clipboard",
  clipboardRead: "Read the clipboard",
  notifications: "Show notifications",
  geolocation: "Know your location",
  management: "Manage other extensions",
  nativeMessaging: "Talk to programs on your computer",
  proxy: "Control proxy settings",
  privacy: "Change privacy settings",
};

export const ExtManager = {
  paused: new Map(), // id -> MB it used when it was switched off
  // Updates that ask for new permissions, waiting for the person:
  // id -> { name, version, from (the version it would replace), lines, resolve, reject }
  updates: new Map(),
  _told: new Set(), // "id version" already announced, so a declined update is not announced every day
  onUpdateWaiting: name => Services.wm.getMostRecentWindow("coldfox:main")?.coldfoxExtensionUpdate?.(name),
  // callback(name, mb). Told in the window used last: a window's function kept here would keep
  // that window in memory after it closed.
  onPaused: (name, mb) => Services.wm.getMostRecentWindow("coldfox:main")?.coldfoxExtensionPaused?.(name, mb),
  _timer: null,

  get limitMB() {
    return Services.prefs.getIntPref(PREF_LIMIT, 150);
  },

  start() {
    if (!this._timer) {
      this._timer = setInterval(() => this.enforce().catch(console.error), 60000);
      this.enforceSignatures().catch(console.error);
      Services.obs.addObserver({ observe: subject => this.askAboutUpdate(subject.wrappedJSObject) }, "webextension-update-permission-prompt");
    }
  },

  // The engine updates extensions by itself, but an update that wants more than the extension
  // has waits for an answer. Firefox's front end gives it; with nobody listening the update
  // would never be installed. One that asks for nothing worth a warning goes straight on.
  askAboutUpdate(info) {
    try {
      let id = info.existingAddon.id;
      this._drop(id); // this update takes the place of one still waiting
      const { ExtensionData } = ChromeUtils.importESModule("resource://gre/modules/Extension.sys.mjs");
      let strings = ExtensionData.formatPermissionStrings({ addon: info.addon, permissions: info.permissions, type: "update" });
      let lines = [...strings.msgs, strings.dataCollectionPermissions?.msg].filter(Boolean);
      if (!lines.length) {
        info.resolve();
        return;
      }
      let { name, version } = info.addon;
      this.updates.set(id, { name, version, from: info.existingAddon.version, lines, resolve: info.resolve, reject: info.reject });
      if (!this._told.has(id + " " + version)) {
        this._told.add(id + " " + version);
        this.onUpdateWaiting(name);
      }
    } catch (e) {
      console.error(e);
      info.reject(); // never give out a permission nobody was asked about
    }
  },

  _drop(id) {
    this.updates.get(id)?.reject();
    this.updates.delete(id);
  },

  // The update waiting for this extension, while the question still holds. After another version
  // was installed, or the extension removed, a yes would put the old update back.
  _waiting(id, addon) {
    let update = this.updates.get(id);
    if (update && (!addon || addon.version !== update.from || addon.pendingOperations & AddonManager.PENDING_UNINSTALL)) {
      this._drop(id);
      return undefined;
    }
    return update;
  },

  // confirm(name, lines) -> Promise<boolean>. "No" drops this update; the next check offers it again.
  async reviewUpdate(id, confirm) {
    let update = this._waiting(id, await AddonManager.getAddonByID(id));
    if (!update) {
      return;
    }
    let ok = await confirm(update.name, update.lines);
    // answered meanwhile in another window, or the extension was changed or removed
    if (this._waiting(id, await AddonManager.getAddonByID(id)) === update) {
      this.updates.delete(id);
      ok ? update.resolve() : update.reject();
    }
  },

  // Extensions installed before signatures were required keep running until the engine
  // looks at them again, up to a day later. So look at every start.
  async enforceSignatures() {
    if (!Services.prefs.getBoolPref("xpinstall.signatures.required", false)) {
      return;
    }
    await AddonManager.getAddonsByTypes(["extension"]); // loads the add-on database
    const { XPIExports } = ChromeUtils.importESModule("resource://gre/modules/addons/XPIExports.sys.mjs");
    XPIExports.XPIDatabase.updateAddonAppDisabledStates();
  },

  _isUserExtension(a) {
    return a.type === "extension" && !a.isBuiltin && !a.isSystem && a.id !== "default-theme@mozilla.org";
  },

  async list() {
    let all = (await AddonManager.getAddonsByTypes(["extension"])).filter(a => this._isUserExtension(a));
    // Nothing running: no reason to make the person wait for a memory report.
    let usage = all.some(a => a.isActive) ? await this.measure() : new Map();
    return all.map(a => ({
      id: a.id,
      name: a.name,
      version: a.version,
      enabled: a.isActive,
      mb: Math.round((usage.get(a.id) || 0) / 1048576),
      pausedMB: this.paused.get(a.id) || 0,
      update: this._waiting(a.id, a)?.version || "",
      unsigned: a.appDisabled && a.signedState <= AddonManager.SIGNEDSTATE_MISSING,
    }));
  },

  // Memory in bytes used by each running extension's own pages (background etc). The engine
  // silently drops a report asked for while another is running, so callers share one.
  measure() {
    return (this._measuring ||= this._report().finally(() => (this._measuring = null)));
  },

  _report() {
    return new Promise(resolve => {
      let mgr = Cc["@mozilla.org/memory-reporter-manager;1"].getService(Ci.nsIMemoryReporterManager);
      let bytes = new Map();
      // The one running may be someone else's (about:memory): then ours never ends.
      let giveUp = setTimeout(() => resolve(new Map()), 30000);
      mgr.getReports(
        {
          callback(process, path, kind, units, amount) {
            let m = /^explicit\/window-objects\/top\(moz-extension:[\\/]{1,2}([0-9a-f-]+)[\\/]/.exec(path);
            if (!m) {
              return;
            }
            let id = WebExtensionPolicy.getByHostname(m[1])?.id;
            if (id) {
              bytes.set(id, (bytes.get(id) || 0) + amount);
            }
          },
        },
        null,
        { callback() { clearTimeout(giveUp); resolve(bytes); } },
        null,
        false
      );
    });
  },

  // Switches off every extension that is above the limit. Returns their names.
  async enforce() {
    let limit = this.limitMB;
    if (limit <= 0) {
      return [];
    }
    // Measuring walks the memory of every process, so it only runs when an extension is on.
    let addons = await AddonManager.getAddonsByTypes(["extension"]);
    if (!addons.some(a => a.isActive && this._isUserExtension(a))) {
      return [];
    }
    let usage = await this.measure();
    let stopped = [];
    for (let [id, bytes] of usage) {
      let mb = Math.round(bytes / 1048576);
      if (mb <= limit) {
        continue;
      }
      let addon = await AddonManager.getAddonByID(id);
      if (addon && this._isUserExtension(addon) && addon.isActive) {
        this.paused.set(id, mb);
        console.log("ColdFox: disabling " + addon.name);
        await addon.disable();
        console.log("ColdFox: disabled " + addon.name);
        stopped.push(addon.name);
        this.onPaused?.(addon.name, mb);
      }
    }
    return stopped;
  },

  async setEnabled(id, on) {
    let addon = await AddonManager.getAddonByID(id);
    if (!addon) {
      return;
    }
    if (on) {
      this.paused.delete(id);
      await addon.enable();
    } else {
      await addon.disable();
    }
  },

  async remove(id) {
    this._drop(id);
    let addon = await AddonManager.getAddonByID(id);
    await addon?.uninstall();
    this.paused.delete(id);
  },

  permissionLines(addon) {
    return this.permissionLinesFrom(addon.userPermissions || {});
  },

  permissionLinesFrom(p) {
    let lines = [];
    for (let o of p.origins || []) {
      lines.push(/^(<all_urls>|\*:\/\/\*\/\*|https?:\/\/\*\/\*)$/.test(o) ? "Read and change data on all websites" : "Access data on " + o.replace(/^\*:\/\//, "").replace(/\/\*$/, ""));
    }
    for (let perm of p.permissions || []) {
      if (PERMISSION_TEXT[perm]) {
        lines.push(PERMISSION_TEXT[perm]);
      }
    }
    return [...new Set(lines)];
  },

  // Installs started from a web page (the "Add to Firefox" button on addons.mozilla.org).
  // Every window sets window.coldfoxInstallUI = { confirm(name, lines) -> Promise<boolean>,
  // added(name), failed(text) }; the window the page is in answers, else the one used last.
  watchWebInstalls() {
    if (this._watching) {
      return;
    }
    this._watching = true;
    const uiFor = browser =>
      browser?.documentGlobal?.coldfoxInstallUI || Services.wm.getMostRecentWindow("coldfox:main")?.coldfoxInstallUI;
    const observer = {
      observe: (subject, topic) => {
        if (topic === "webextension-permission-prompt") {
          let { target, info } = subject.wrappedJSObject;
          let name = info.addon?.name || "this extension";
          let lines = this.permissionLinesFrom(info.permissions || info.addon?.installPermissions || {});
          Promise.resolve(uiFor(target)?.confirm(name, lines)).then(ok => (ok ? info.resolve() : info.reject()), () => info.reject());
        } else if (topic === "addon-install-failed") {
          uiFor(subject.wrappedJSObject.browser)?.failed("The extension could not be installed.");
        }
      },
    };
    Services.obs.addObserver(observer, "webextension-permission-prompt");
    Services.obs.addObserver(observer, "addon-install-failed");
    AddonManager.addInstallListener({
      onInstallEnded: (install, addon) => {
        // an update, such as the engine's daily one, is not an extension being added
        if (addon && addon.type === "extension" && !install.existingAddon) {
          uiFor()?.added(addon.name);
        }
      },
    });
  },

  // confirm(name, lines) -> Promise<boolean> asks the user before anything is installed.
  async _install(install, confirm) {
    install.promptHandler = async info => {
      let ok = await confirm(info.addon.name, this.permissionLines(info.addon));
      if (!ok) {
        throw undefined; // cancels the install
      }
    };
    return new Promise((resolve, reject) => {
      install.addListener({
        onInstallEnded(i, addon) {
          resolve(addon);
        },
        onInstallCancelled() {
          reject(new Error("Canceled."));
        },
        onInstallFailed(i) {
          reject(new Error("Install failed (code " + i.error + ")."));
        },
        onDownloadFailed(i) {
          let unsigned = i.error === AddonManager.ERROR_SIGNEDSTATE_REQUIRED;
          reject(new Error(unsigned ? "This extension is not signed by Mozilla, so it cannot be installed." : "Download failed."));
        },
      });
      install.install();
    });
  },

  async installFromFile(path, confirm) {
    let file = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
    file.initWithPath(path);
    let install = await AddonManager.getInstallForFile(file);
    return this._install(install, confirm);
  },

  // Accepts an addons.mozilla.org page address or a direct .xpi address.
  async installFromUrl(text, confirm) {
    let url = text.trim();
    let m = AMO_PAGE.exec(url);
    if (m) {
      let res = await fetch("https://addons.mozilla.org/api/v5/addons/addon/" + m[1] + "/");
      if (!res.ok) {
        throw new Error("Extension not found on addons.mozilla.org.");
      }
      url = (await res.json()).current_version?.file?.url;
      if (!url) {
        throw new Error("No download found for this extension.");
      }
    }
    if (!/^https:\/\/.+\.xpi(\?.*)?$/i.test(url) && !m) {
      throw new Error("Use an addons.mozilla.org page address or an https link to an .xpi file.");
    }
    let install = await AddonManager.getInstallForURL(url, { telemetryInfo: { source: "coldfox" } });
    return this._install(install, confirm);
  },
};

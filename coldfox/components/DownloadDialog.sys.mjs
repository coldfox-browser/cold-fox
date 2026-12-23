/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// The silent "save this file" step used instead of Firefox's dialog. It lives in a
// module, not in a window: the engine keeps asking it after the first window is gone.

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  Downloads: "resource://gre/modules/Downloads.sys.mjs",
  DownloadPaths: "resource://gre/modules/DownloadPaths.sys.mjs",
  FileUtils: "resource://gre/modules/FileUtils.sys.mjs",
});

const dialog = {
  QueryInterface: ChromeUtils.generateQI([Ci.nsIHelperAppLauncherDialog]),
  show(launcher) {
    launcher.MIMEInfo.preferredAction = Ci.nsIMIMEInfo.saveToDisk;
    launcher.saveToDisk(null, false);
  },
  promptForSaveToFileAsync(launcher, ctx, suggestedName, suggestedExt) {
    (async () => {
      let dir = await lazy.Downloads.getPreferredDownloadsDirectory();
      let name = (suggestedName || "download") + (suggestedName && suggestedName.includes(".") ? "" : suggestedExt || "");
      name = lazy.DownloadPaths.sanitize(name) || "download";
      let file = new lazy.FileUtils.File(PathUtils.join(dir, name));
      launcher.saveDestinationAvailable(lazy.DownloadPaths.createNiceUniqueFile(file), true);
    })().catch(e => {
      console.error(e);
      launcher.saveDestinationAvailable(null);
    });
  },
};

let registered = false;

export function registerDownloadDialog() {
  if (registered) {
    return;
  }
  Components.manager.QueryInterface(Ci.nsIComponentRegistrar).registerFactory(
    Components.ID("{8d2c7b1e-5a64-4f0e-9c3a-2b1f6e7d4a90}"), "ColdFoxHelperDialog",
    "@mozilla.org/helperapplauncherdialog;1",
    { QueryInterface: ChromeUtils.generateQI([Ci.nsIFactory]), createInstance: iid => dialog.QueryInterface(iid) });
  registered = true;
}

/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

const MAIN_WINDOW_URL = "chrome://coldfox/content/main.xhtml";

// Registers the toolkit's page actors (find, extension conduits, ...) and tells
// the WebExtension machinery about our own glue script.
ChromeUtils.importESModule("resource://gre/modules/ActorManagerParent.sys.mjs");
for (let [category, name, url] of [
  ["webextension-modules", "coldfox", "chrome://coldfox/content/ext-coldfox.json"],
  ["webextension-scripts", "c-coldfox", "chrome://coldfox/content/ext-coldfox.js"],
  ["webextension-scripts-addon", "coldfox", "chrome://coldfox/content/ext-coldfox-child.js"],
]) {
  Services.catMan.addCategoryEntry(category, name, url, false, true);
}

// Opens the Cold Fox window on startup and for later launches.
export class ColdFoxCommandLineHandler {
  QueryInterface = ChromeUtils.generateQI(["nsICommandLineHandler"]);

  handle(cmdLine) {
    dump("ColdFox: command line handler running\n");
    try {
      this._handle(cmdLine);
    } catch (e) {
      dump("ColdFox: handler error: " + e + "\n" + e.stack + "\n");
    }
  }

  _handle(cmdLine) {
    let existing = Services.wm.getMostRecentWindow("coldfox:main");
    let urls = [];
    for (let i = 0; i < cmdLine.length; i++) {
      let arg = cmdLine.getArgument(i);
      if (!arg.startsWith("-")) {
        urls.push(arg);
      }
    }
    if (existing) {
      existing.focus();
      if (urls.length) {
        existing.postMessage({ coldfoxOpenUrls: urls }, "*");
      }
    } else {
      let args = Cc["@mozilla.org/array;1"].createInstance(Ci.nsIMutableArray);
      let str = Cc["@mozilla.org/supports-string;1"].createInstance(
        Ci.nsISupportsString
      );
      str.data = urls.join("|");
      args.appendElement(str);
      Services.ww.openWindow(
        null,
        MAIN_WINDOW_URL,
        "_blank",
        "chrome,dialog=no,all,resizable,width=1280,height=820",
        args
      );
    }
    cmdLine.preventDefault = true;
  }

  get helpInfo() {
    return "  <url>              Open a page in Cold Fox\n";
  }
}

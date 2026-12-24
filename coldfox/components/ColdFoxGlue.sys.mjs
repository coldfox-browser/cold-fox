/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

const MAIN_WINDOW_URL = "chrome://coldfox/content/main.xhtml";

// Registers the toolkit's page actors (find, extension conduits, ...). Our own glue for
// the WebExtension machinery is declared in extensions-coldfox.manifest.
ChromeUtils.importESModule("resource://gre/modules/ActorManagerParent.sys.mjs");

// The engine does not look for localization in the application's own folder unless told to.
// Without the brand's name from there, its built-in pages (the HTTPS-Only warning among
// them) come up with no text at all.
if (!L10nRegistry.getInstance().hasSource("coldfox-app")) {
  L10nRegistry.getInstance().registerSources([new L10nFileSource("coldfox-app", "app", ["en-US"], "resource:///localization/{locale}/")]);
}

// Addresses handed to us by other programs: web pages and files only, never browser pages
// (chrome:, about:) or scripts.
function externalUrl(cmdLine, arg) {
  let uri;
  try {
    // A file named from the folder the program was started in: "#", "?" and "%" are part of
    // its name, not of an address. (A name cannot hold ":", so this is not an address.)
    if (arg && !arg.includes(":") && !arg.startsWith("\\")) {
      let file = cmdLine.resolveFile(arg);
      if (file?.isFile()) {
        return Services.io.newFileURI(file).spec;
      }
    }
    // The engine only takes a Windows path with backslashes; "C:/x" would be the scheme "c:".
    if (/^[a-z]:\//i.test(arg)) {
      arg = arg.replaceAll("/", "\\");
    }
    uri = cmdLine.resolveURI(arg);
    // "example.com" resolves to a file that is not there and "localhost:3000" looks like
    // a scheme: treat both as web addresses. The scheme check below still applies.
    if (/^[\w.-]+:\d+(\/|$)/.test(arg) || (uri.schemeIs("file") && !uri.QueryInterface(Ci.nsIFileURL).file.exists())) {
      uri = Services.uriFixup.getFixupURIInfo(arg).preferredURI || uri;
    }
  } catch (e) {
    return null;
  }
  let allowed = uri.schemeIs("http") || uri.schemeIs("https") || uri.schemeIs("file") || uri.spec === "about:blank";
  return allowed ? uri.spec : null;
}

// The last used Cold Fox window of the asked kind, or null.
function lastWindow(isPrivate) {
  let win = Services.wm.getMostRecentWindow(isPrivate ? "coldfox:private" : "coldfox:main");
  // a private window calls itself "coldfox:main" until its scripts have run
  return win && !!win.browsingContext?.usePrivateBrowsing === isPrivate ? win : null;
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
    // "-private-window <url>" (Windows may send it after -osint too): nothing of it may land
    // in a normal window, where it would be recorded.
    let isPrivate = cmdLine.findFlag("private-window", false) >= 0;
    let existing = lastWindow(isPrivate);
    const { ExtBridge } = ChromeUtils.importESModule("resource:///modules/ExtBridge.sys.mjs");
    let kind = isPrivate ? "private" : "normal";
    let opening = ExtBridge.opening[kind];
    let urls = [];
    for (let i = 0; i < cmdLine.length; i++) {
      let arg = cmdLine.getArgument(i);
      if (!arg.startsWith("-")) {
        let url = externalUrl(cmdLine, arg);
        if (url) {
          urls.push(url);
        }
      }
    }
    if (existing) {
      existing.focus();
      if (urls.length) {
        // Kept on the window too: one that is still opening does not hear the message yet.
        (existing.coldfoxLinks ||= []).push(...urls);
        existing.postMessage({ coldfoxOpenUrls: urls }, "*");
      }
    } else if (opening && !opening.window.closed) {
      // Several files opened at once start the program once each, before the first window
      // is there: they become tabs of that window, not a window each.
      opening.links.push(...urls);
    } else {
      let args = Cc["@mozilla.org/array;1"].createInstance(Ci.nsIMutableArray);
      let str = Cc["@mozilla.org/supports-string;1"].createInstance(
        Ci.nsISupportsString
      );
      str.data = urls.join("\n");
      args.appendElement(str);
      let window = Services.ww.openWindow(
        null,
        MAIN_WINDOW_URL,
        "_blank",
        "chrome," + (isPrivate ? "private," : "") + "dialog=no,all,resizable,width=1280,height=820",
        args
      );
      ExtBridge.opening[kind] = { window, links: [] };
    }
    cmdLine.preventDefault = true;
  }

  get helpInfo() {
    return "  <url>              Open a page in Cold Fox\n" +
      "  --private-window [<url>] Open it in a private window\n";
  }
}

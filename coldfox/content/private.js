/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

// Private windows (Ctrl+Shift+P). The engine keeps their cookies, cache and site storage
// in memory and drops them when the last one closes; Cold Fox records nothing about them.

const PRIVATE = window.browsingContext.usePrivateBrowsing;

if (PRIVATE) {
  // Not a "coldfox:main" window: extensions and anything that collects the windows' tabs
  // pass it by, and links from other programs come here only with -private-window.
  document.documentElement.setAttribute("windowtype", "coldfox:private");
  document.documentElement.setAttribute("private", "");
}

// The engine takes a private session to be over when its last private page is gone: it then
// drops the cookies, cancels the running downloads and takes them off the list. The start
// page and Settings have no page behind them, so a download typed there (its tab goes back
// to the start page) never started. Each private window therefore keeps one blank page of
// its own, and the session ends when the last private window closes.
function keepPrivateSession() {
  let keeper = document.createXULElement("browser");
  keeper.id = "private-keeper";
  keeper.setAttribute("type", "content"); // only content pages count
  keeper.hidden = true;
  // not remote, to cost no process: its load events must not look like the window's own
  for (let type of ["DOMContentLoaded", "load", "pageshow"]) {
    keeper.addEventListener(type, e => e.stopPropagation());
  }
  document.documentElement.append(keeper);
}

function openPrivateWindow() {
  // not while the first-run setup is still up
  if (Services.prefs.getBoolPref("coldfox.setup.done", false)) {
    Services.ww.openWindow(null, "chrome://coldfox/content/main.xhtml", "_blank", "chrome,private,dialog=no,all,resizable,width=1280,height=820", null);
  }
}

// What a page sends up (right-click, middle-click) has to reach the window it is in: a
// private page's link must never open in a normal window, where it would be recorded.
const windowOfPage = browser => browser.ownerDocument.defaultView;

function onPageMenu(browser, data) {
  if (selected?.browser === browser) {
    pageMenu(browser, data);
  }
}

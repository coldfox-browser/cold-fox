/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Runs in the page's process: adds our "hide ads" stylesheets to every page.
export class ColdFoxAdBlockChild extends JSWindowActorChild {
  handleEvent(event) {
    if (event.type !== "DOMDocElementInserted" || !Services.prefs.getBoolPref("coldfox.adblock", true)) {
      return;
    }
    let win = this.contentWindow;
    if (!win) {
      return;
    }
    let utils = win.windowUtils;
    try {
      utils.loadSheetUsingURIString("resource://coldfox-cosmetic/adblock-cosmetic.css", utils.USER_SHEET);
    } catch (e) {
      // sheet not written yet
    }
    let host = win.location.hostname;
    if (host) {
      this.sendQuery("css", host).then(css => {
        if (css && this.contentWindow) {
          utils.loadSheetUsingURIString("data:text/css," + encodeURIComponent(css), utils.USER_SHEET);
        }
      }).catch(() => {});
    }
  }

  receiveMessage({ name, data }) {
    if (name === "probe") {
      let el = this.document.querySelector(data);
      return el ? this.contentWindow.getComputedStyle(el).display : "missing";
    }
    return null;
  }
}

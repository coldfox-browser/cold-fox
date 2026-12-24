/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Carries a page's full screen messages to the window that shows it.

export class ColdFoxFullscreenParent extends JSWindowActorParent {
  receiveMessage({ name }) {
    let browser = this.browsingContext.top.embedderElement;
    if (!browser) {
      return;
    }
    this.screen = browser.documentGlobal.ColdFoxFullscreen;
    if (name === "request") {
      this.manager.fullscreen = true;
      this.screen?.request(this, browser);
    } else if (name === "entered") {
      this.screen?.next(this);
    } else if (name === "exit") {
      this.manager.fullscreen = false;
      this.screen?.exit(browser);
    } else if (name === "painted") {
      Services.obs.notifyObservers(browser.documentGlobal, "fullscreen-painted");
    }
  }

  // The frame navigated, closed or crashed.
  didDestroy() {
    this.screen?.gone(this);
  }
}

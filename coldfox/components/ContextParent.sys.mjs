/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// The window sets onMenu; the page-side actor reports right-clicks to it.
export const ColdFoxContextHook = { onMenu: null, onOpenLink: null };

export class ColdFoxContextParent extends JSWindowActorParent {
  receiveMessage({ name, data }) {
    if (name === "openlink") {
      let browser = this.browsingContext.top.embedderElement;
      if (browser && /^https?:/i.test(data.url)) {
        ColdFoxContextHook.onOpenLink?.(browser, data);
      }
      return;
    }
    if (name === "menu") {
      let browser = this.browsingContext.top.embedderElement;
      if (browser) {
        ColdFoxContextHook.onMenu?.(browser, data);
      }
    }
  }
}

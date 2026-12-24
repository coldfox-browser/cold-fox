/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Every window sets onMenu and onOpenLink; what happens in a page goes to the window that
// page is in. Assigning a function files it under the window it came from, until that window
// closes: a function kept here would keep the whole closed window in memory.
const windowHooks = new Map(); // window id -> { onMenu, onOpenLink }
const idOf = win => win.browsingContext.id;

const perWindow = name => ({
  get: () => (browser, data) => windowHooks.get(idOf(browser.ownerDocument.defaultView))?.[name]?.(browser, data),
  set(fn) {
    let win = Cu.getGlobalForObject(fn);
    let id = idOf(win);
    if (!windowHooks.has(id)) {
      win.addEventListener("unload", () => windowHooks.delete(id), { once: true });
    }
    windowHooks.set(id, { ...windowHooks.get(id), [name]: fn });
  },
});

export const ColdFoxContextHook = Object.defineProperties({}, {
  onMenu: perWindow("onMenu"),
  onOpenLink: perWindow("onOpenLink"),
});

export class ColdFoxContextParent extends JSWindowActorParent {
  receiveMessage({ name, data }) {
    if (name === "spelling") {
      return ChromeUtils.importESModule("resource:///modules/SpellCheck.sys.mjs").SpellCheck.active();
    }
    if (name === "spelling-set") {
      ChromeUtils.importESModule("resource:///modules/SpellCheck.sys.mjs").SpellCheck.forgetSites();
      return undefined;
    }
    // The principal of the frame that was clicked, taken from our side of the process
    // boundary: addresses from the page are opened with it, never with ours.
    let principal = this.manager.documentPrincipal;
    if (name === "openlink") {
      let browser = this.browsingContext.top.embedderElement;
      if (browser && /^https?:/i.test(data.url)) {
        ColdFoxContextHook.onOpenLink?.(browser, { ...data, principal });
      }
      return;
    }
    if (name === "menu") {
      let browser = this.browsingContext.top.embedderElement;
      if (browser) {
        // The clicked frame is the one that sent this, whatever the message says: another
        // site's frame in the same tab must not act as it, or send it commands.
        ColdFoxContextHook.onMenu?.(browser, { ...data, frame: this.browsingContext.id, principal });
      }
    }
    return undefined;
  }
}

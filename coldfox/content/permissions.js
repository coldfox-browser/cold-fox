/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// The Allow / Block bar for site permissions. A request belongs to the tab that
// made it: it shows only while that tab is selected and dies with its page.

const { ColdFoxPermissions } = ChromeUtils.importESModule("resource:///modules/Permissions.sys.mjs");

const PERMISSION_WORDS = {
  geo: "know your location",
  camera: "use your camera",
  microphone: "use your microphone",
  "camera,microphone": "use your camera and microphone",
  "desktop-notification": "show notifications",
};

// var, not const: the permissions module reaches it as a property of the window.
var ColdFoxPermissionBar = {
  bar: null,
  queue: [],
  shown: null,
  armTimer: null,

  init() {
    this.bar = document.getElementById("permbar");
    this.bar.querySelector(".perm-allow").addEventListener("click", () => this.answer(true));
    this.bar.querySelector(".perm-block").addEventListener("click", () => this.answer(false));
    globalThis.window?.addEventListener?.("resize", () => this.shown && this.place());
    ColdFoxPermissions.init();
  },

  // Resolves to {allow, remember}, or null if the page went away unanswered.
  ask(browser, info) {
    return new Promise(resolve => {
      this.queue.push({ browser, page: browser.browsingContext.currentWindowGlobal, info, resolve });
      this.update();
    });
  },

  asks(browser) {
    return this.queue.some(q => q.browser === browser);
  },

  update() {
    if (!this.bar) {
      return;
    }
    this.queue = this.queue.filter(q => {
      if (q.browser.isConnected && q.browser.browsingContext?.currentWindowGlobal === q.page) {
        return true;
      }
      q.resolve(null);
      return false;
    });
    let next = this.queue.find(q => q.browser === selected?.browser) || null;
    if (next !== this.shown) {
      this.shown = next;
      this.paint();
    }
  },

  paint() {
    clearTimeout(this.armTimer);
    if (!this.shown) {
      // before hiding it, so the focus can leave it
      globalThis.ColdFoxA11y?.permissionBar(this.bar, false);
      this.bar.hidden = true;
      return;
    }
    this.bar.hidden = false;
    // In full screen the page draws everything, and the bar belongs under the address bar.
    if (document.fullscreenElement) {
      ColdFoxFullscreen.leave();
    }
    let { keys, origin, embeddedIn, canRemember } = this.shown.info;
    this.bar.querySelector(".perm-origin").textContent = tr(origin); // or "This local file"
    this.bar.querySelector(".perm-what").textContent = tr(" wants to {what}.", { what: tr(PERMISSION_WORDS[keys.join()]) });
    let note = this.bar.querySelector(".perm-note");
    note.hidden = !embeddedIn;
    note.textContent = embeddedIn ? tr("It is a frame inside {site}, which gets the permission too.", { site: tr(embeddedIn) }) : "";
    this.bar.querySelector(".perm-remember").hidden = !canRemember;
    this.bar.querySelector("input").checked = false;
    // A page can time its request so the button lands under a click already on its
    // way: Allow only works after the bar has been visible for a moment.
    let allow = this.bar.querySelector(".perm-allow");
    allow.disabled = true;
    this.armTimer = setTimeout(() => (allow.disabled = false), 600);
    this.place();
    globalThis.ColdFoxA11y?.permissionBar(this.bar, true);
  },

  // Hang from the address bar, over the toolbar, where no page can draw. In a narrow
  // window it moves left, so that Block and Allow stay on screen.
  place() {
    let anchor = document.getElementById("urlbar").getBoundingClientRect();
    this.bar.style.left = Math.max(12, Math.min(anchor.left, (globalThis.window?.innerWidth || 9999) - (this.bar.offsetWidth || 0) - 12)) + "px";
    this.bar.style.top = Math.max(12, anchor.bottom - 4) + "px";
  },

  answer(allow) {
    let request = this.shown;
    let remember = this.bar.querySelector("input").checked;
    this.update(); // the page may have changed since the bar was painted
    if (!request || this.shown !== request) {
      return;
    }
    // Answer every identical request the page queued up while the bar was open.
    let same = this.queue.filter(q => q.browser === request.browser && q.info.id === request.info.id);
    this.queue = this.queue.filter(q => !same.includes(q));
    same.forEach(q => q.resolve({ allow, remember }));
    this.update();
  },
};

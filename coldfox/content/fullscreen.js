/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

// Element full screen (video players). The window goes full screen with the tab's
// <browser> on top of everything, then the page inside finishes its own change.

var ColdFoxFullscreen = {
  browser: null, // the tab that is full screen, or on its way there
  origin: null, // actor of the frame that asked
  frames: new Set(), // every frame that was told to enter, to be told to leave
  watcher: null,
  hint: null,

  request(actor, browser) {
    if (browser !== selected?.browser) {
      return;
    }
    this.browser = browser;
    this.origin = actor;
    this.frames.add(actor);
    window.windowUtils.remoteFrameFullscreenChanged(browser);
  },

  // The window (or an outer frame) is ready. Frames from other sites live in their own
  // process, so each page around the one that asked has to enter first, inside out.
  next(actor) {
    let child = actor.browsingContext;
    while (child.parent && child.parent.currentWindowGlobal.osPid === child.currentWindowGlobal.osPid) {
      child = child.parent;
    }
    if (child.parent) {
      let around = child.parent.currentWindowGlobal.getActor("ColdFoxFullscreen");
      this.frames.add(around);
      around.sendAsyncMessage("enter", { frame: child });
    } else {
      this.origin?.sendAsyncMessage("enter", {});
    }
  },

  entered() {
    closeMenu(); // it belongs to the view from before
    document.documentElement.setAttribute("domfullscreen", "true");
    // Switching to another tab leaves full screen.
    this.watcher?.disconnect();
    this.watcher = new MutationObserver(() => {
      if (this.browser?.hidden) {
        this.leave();
      }
    });
    this.watcher.observe(this.browser, { attributes: true, attributeFilter: ["hidden"] });

    let host = "";
    try {
      host = this.origin.manager.documentPrincipal.URI.displayHostPort;
    } catch (e) {
      // no host: a data: or file: page
    }
    this.hint?.remove();
    let hint = el("div", { id: "fs-hint", popover: "manual", text: tr("{site} is full screen. Press Esc to leave.", { site: host || tr("This page") }) });
    this.hint = hint;
    document.documentElement.append(hint);
    hint.showPopover();
    globalThis.ColdFoxA11y?.announce(hint.textContent);
    setTimeout(() => hint.remove(), 3000);

    this.next(this.origin);
  },

  // A page asked to leave.
  exit(browser) {
    if (browser === this.browser) {
      window.windowUtils.remoteFrameFullscreenReverted();
      this.end();
    }
  },

  // We have to leave.
  leave() {
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }
    this.end();
  },

  gone(actor) {
    if (this.frames.delete(actor)) {
      this.leave();
    }
  },

  // The window is out of full screen: the pages follow.
  end() {
    closeMenu();
    document.documentElement.removeAttribute("domfullscreen");
    this.watcher?.disconnect();
    this.watcher = null;
    this.hint?.remove();
    this.hint = null;
    let frames = [...this.frames];
    this.frames.clear();
    this.browser = this.origin = null;
    for (let actor of frames) {
      try {
        actor.sendAsyncMessage("leave");
      } catch (e) {
        // that frame is already gone
      }
    }
  },
};

// The toolbar and the panels are not drawn while something in a page fills the screen, so
// whatever opens one of them leaves full screen first.
function leaveFullScreen() {
  if (document.fullscreenElement) {
    ColdFoxFullscreen.leave();
  }
}

window.addEventListener("MozDOMFullscreen:Entered", e => {
  if (e.target === ColdFoxFullscreen.browser) {
    ColdFoxFullscreen.entered();
  }
}, true);

window.addEventListener("MozDOMFullscreen:Exited", () => ColdFoxFullscreen.end(), true);

// The engine itself leaves full screen on Esc. Keep the key from our shortcuts, which
// would also stop the page from loading (and with it the video).
window.addEventListener("keydown", e => {
  if (e.key === "Escape" && document.fullscreenElement) {
    e.stopImmediatePropagation();
  }
}, true);

window.addEventListener("DOMContentLoaded", () => {
  try {
    ChromeUtils.registerWindowActor("ColdFoxFullscreen", {
      parent: { esModuleURI: "resource:///modules/ColdFoxFullscreenParent.sys.mjs" },
      child: {
        esModuleURI: "resource:///modules/ColdFoxFullscreenChild.sys.mjs",
        events: {
          "MozDOMFullscreen:Request": {},
          "MozDOMFullscreen:Exit": {},
          "MozDOMFullscreen:Entered": {},
          "MozDOMFullscreen:Exited": {},
        },
      },
      messageManagerGroups: ["browsers"],
      allFrames: true,
      safeForUntrustedWebProcess: true,
    });
  } catch (e) {
    // already registered by another window
  }
}, { once: true });

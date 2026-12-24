/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

// Picture in picture. The engine brings the floating player (toolkit's PictureInPicture),
// which asks the window the video is in for parts of Firefox's tab browser and address bar.
// Here is the little of them that it uses. The hidden address bar parts are in main.xhtml.

var ColdFoxPip = {
  // Is a player open for a video of this window?
  isOpen() {
    return [...Services.wm.getEnumerator("Toolkit:PictureInPicture")].some(w => w.opener === window);
  },

  // Does a video of this tab play in a player? Such a tab keeps running and stays awake.
  keeps(browser) {
    if (!browser || !this.isOpen()) {
      return false;
    }
    let { PictureInPicture } = ChromeUtils.importESModule("moz-src:///toolkit/components/pictureinpicture/PictureInPicture.sys.mjs");
    return PictureInPicture.isOriginatingBrowser(browser);
  },

  // The shortcut: the engine picks the video in the frame that has the focus (the focused
  // one, else the playing one, else the longest) and opens or closes its player.
  toggle() {
    let browser = selected?.browser;
    if (!browser) {
      return;
    }
    let bc = Services.focus.focusedContentBrowsingContext;
    if (bc?.top.id !== browser.browsingContext.id) {
      bc = browser.browsingContext;
    }
    bc.currentWindowGlobal?.getActor("PictureInPictureLauncher").sendAsyncMessage("PictureInPicture:KeyToggle");
  },

  tabs: {
    getTabForBrowser: browser => tabs.find(t => t.browser === browser)?.node || null,
    get selectedBrowser() {
      return selected?.browser;
    },
    get selectedTab() {
      return selected?.node;
    },
    // the player's "back to tab" button
    set selectedTab(node) {
      let tab = tabs.find(t => t.node === node);
      if (tab) {
        selectTab(tab);
      }
    },
    get tabContainer() {
      return $("tabs");
    },
    shouldActivateDocShell: browser => browser === selected?.browser,
    removeTab(node) {
      let tab = tabs.find(t => t.node === node);
      if (tab) {
        closeTab(tab);
      }
    },
  },
};

// Only while a player is open: other parts of the engine take a window with a gBrowser for
// a Firefox window, so the rest of the time there is none.
Object.defineProperty(window, "gBrowser", {
  configurable: true,
  get: () => (ColdFoxPip.isOpen() ? ColdFoxPip.tabs : undefined),
});

// The player also asks for one of Firefox's own string files, which is not here, and a missing
// file leaves it with no text at all (no button names or tooltips). Cold Fox's stand-in
// (browserSets.ftl) has what it needs: the keys that let the shortcut close it too.
if (!L10nRegistry.getInstance().hasSource("coldfox-pip")) {
  L10nRegistry.getInstance().registerSources([new L10nFileSource("coldfox-pip", "app", ["en-US"], "chrome://coldfox/content/l10n/{locale}/")]);
}

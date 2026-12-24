/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// The engine's "Prompt" actor. Without it a page calling alert(), confirm() or prompt()
// crashes its content process. The window draws those three itself (see dialogs.js).

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  PromptUtils: "resource://gre/modules/PromptUtils.sys.mjs",
});

const PAGE_DIALOGS = new Set(["alert", "alertCheck", "confirm", "confirmCheck", "prompt"]);

export class PromptParent extends JSWindowActorParent {
  receiveMessage({ name, data }) {
    if (name !== "Prompt:Open") {
      return undefined;
    }
    let browser = this.browsingContext.top.embedderElement;
    // The tab was closed or put to sleep while the question was on its way. Nobody is left
    // to answer, and the dialog window below would block whatever window is in front.
    if (this.browsingContext.isContent && !browser?.isConnected) {
      return undefined;
    }
    let win = browser?.documentGlobal;
    let isTab = browser?.getAttribute("messagemanagergroup") === "browsers";
    if (isTab && win.ColdFoxDialogs && PAGE_DIALOGS.has(data.promptType) && data.modalType !== Services.prompt.MODAL_TYPE_WINDOW) {
      if (!this.windowContext.isActiveInTab) {
        return undefined;
      }
      this.dialogs = win.ColdFoxDialogs;
      return this.dialogs.ask(browser, this, data);
    }
    // Everything else (sign-in boxes and the like) keeps the engine's own dialog window.
    let bag = lazy.PromptUtils.objectToPropBag(data);
    let uri = "chrome://global/content/" + (data.promptType === "select" ? "selectDialog" : "commonDialog") + ".xhtml";
    Services.ww.openWindow(win || Services.ww.activeWindow, uri, "_blank", "centerscreen,chrome,modal,titlebar", bag);
    lazy.PromptUtils.propBagToObject(bag, data);
    return data;
  }

  didDestroy() {
    this.dialogs?.dismiss(this);
  }
}

/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

// Printing with a preview: the engine's own print panel (preview, printer, pages,
// orientation, scale), shown over the tab being printed. The engine's printUtils.js
// runs it; what that expects of the window around it is provided here.

var ColdFoxPrint = {
  boxes: new Map(), // the printed tab's browser -> the box its panel is drawn in

  // printUtils.js is read the first time something is printed.
  get utils() {
    if (!window.PrintUtils) {
      // the script and the panel look for these on the window itself
      window.XPCOMUtils ||= ChromeUtils.importESModule("resource://gre/modules/XPCOMUtils.sys.mjs").XPCOMUtils;
      window.AppConstants = ChromeUtils.importESModule("resource://gre/modules/AppConstants.sys.mjs").AppConstants;
      Services.scriptloader.loadSubScript("chrome://global/content/printUtils.js", window);
      window.PrintUtils.getTabDialogBox = browser => this.box(browser);
    }
    return window.PrintUtils;
  },

  // Ctrl+P and the page menu.
  print() {
    let browser = $("content").hidden ? null : selected?.browser;
    if (!browser?.browsingContext?.currentWindowGlobal) {
      return; // the start page and Settings have no page to print
    }
    if (this.has(browser)) {
      this.focus(browser);
      return;
    }
    leaveFullScreen();
    globalThis.ColdFoxScreenshot?.close(); // it would cover the preview
    this.utils.startPrintWindow(browser.browsingContext);
  },

  // A page called window.print(). The engine wants the browser that will hold its copy
  // of the page, and holds the page's script until that browser is gone.
  printForPage(openWindowInfo) {
    let browser = openWindowInfo.parent?.top.embedderElement;
    if (!tabs.some(t => t.browser === browser)) {
      return ColdFoxPageTools.printForPage(openWindowInfo); // no tab to show a panel over
    }
    return this.utils.handleStaticCloneCreatedForPrint(openWindowInfo);
  },

  has(browser) {
    return this.boxes.has(browser);
  },

  // What the engine calls a tab's dialog box: made for one printout, gone after it.
  box(browser) {
    let box = this.boxes.get(browser);
    if (box) {
      return box;
    }
    const xul = (tag, attrs, ...children) => {
      let node = document.createXULElement(tag);
      for (let [name, value] of Object.entries(attrs)) {
        node.setAttribute(name, value);
      }
      node.append(...children);
      return node;
    };
    let template = xul("vbox", { class: "dialogTemplate dialogOverlay", topmost: "true", hidden: "true" },
      xul("hbox", { class: "dialogBox" }, xul("browser", { class: "dialogFrame", autoscroll: "false", disablehistory: "true" })));
    let stack = xul("stack", { class: "printstack", hidden: "true" }, template);
    $("content").append(stack);
    let { SubDialogManager } = ChromeUtils.importESModule("resource://gre/modules/SubDialog.sys.mjs");
    let manager = new SubDialogManager({
      dialogStack: stack,
      dialogTemplate: template,
      orderType: SubDialogManager.ORDER_QUEUE,
      allowDuplicateDialogs: true,
      dialogOptions: { consumeOutsideClicks: false },
    });

    // Leaving the page closes the panel. Held in the box: the browser only keeps a weak reference.
    let listener = {
      QueryInterface: ChromeUtils.generateQI(["nsIWebProgressListener", "nsISupportsWeakReference"]),
      onLocationChange: (webProgress, request, location, flags) => {
        if (webProgress.isTopLevel && !(flags & Ci.nsIWebProgressListener.LOCATION_CHANGE_SAME_DOCUMENT)) {
          this.close(browser);
        }
      },
    };
    browser.addProgressListener(listener, Ci.nsIWebProgress.NOTIFY_LOCATION);

    box = {
      stack,
      manager,
      listener,
      getTabDialogManager: () => manager,
      open: (url, { features, sizeTo } = {}, ...params) => {
        let closedCallback;
        let closedPromise = new Promise(resolve => (closedCallback = resolve));
        let dialog = manager.open(url, { features, sizeTo, closedCallback }, ...params);
        closedPromise.then(() => this.forget(browser, box));
        return { closedPromise, dialog };
      },
    };
    this.boxes.set(browser, box);
    this.sync();
    return box;
  },

  close(browser) {
    this.boxes.get(browser)?.manager.abortDialogs();
  },

  forget(browser, box) {
    if (this.boxes.get(browser) !== box) {
      return;
    }
    this.boxes.delete(browser);
    try {
      browser.removeProgressListener(box.listener);
    } catch (e) {
      // the tab is already gone
    }
    box.stack.remove();
    if (browser === selected?.browser) {
      browser.focus();
    }
  },

  focus(browser) {
    this.boxes.get(browser)?.manager._topDialog?.focus();
  },

  // Only the selected tab's panel is on screen. It stays laid out while it is not: taking
  // it off the page would end the preview.
  sync() {
    for (let [browser, box] of this.boxes) {
      box.stack.classList.toggle("offscreen", browser !== selected?.browser);
    }
    this.focus(selected?.browser);
  },
};

// A tab that is closed (or gives up its page) takes its panel with it.
window.addEventListener("DOMContentLoaded", () => {
  new MutationObserver(records => {
    for (let record of records) {
      for (let node of record.removedNodes) {
        let box = ColdFoxPrint.boxes.get(node);
        if (box) {
          ColdFoxPrint.close(node);
          ColdFoxPrint.forget(node, box);
        }
      }
    }
  }).observe($("content"), { childList: true });
}, { once: true });

/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

// A page's alert(), confirm() and prompt(), drawn over the tab that asked, so the
// other tabs keep working. ColdFoxPromptParent.sys.mjs brings the question here.

var ColdFoxDialogs = {
  items: new Map(), // overlay -> { browser, actor, finish, focus }
  asked: 0,

  ask(browser, actor, args) {
    let host = "";
    try {
      host = actor.manager.documentPrincipal.URI.displayHostPort;
    } catch (e) {
      // no host: a data:, file: or sandboxed page
    }
    let input = args.promptType === "prompt" ? el("input", { type: "text" }) : null;
    if (input) {
      input.value = args.value ?? "";
    }
    let check = args.checkLabel ? el("input", { type: "checkbox" }) : null;
    if (check) {
      check.checked = !!args.checked;
    }
    let ok = el("button", { type: "button", class: "primary", text: "OK" });
    let cancel = args.promptType.startsWith("alert") ? null : el("button", { type: "button", text: "Cancel" });
    let id = "pagedialog-" + ++this.asked;
    input?.setAttribute("aria-labelledby", id + "-text");
    let card = el("div", { class: "pagedialog-card", role: "dialog", "aria-modal": "true", "aria-labelledby": id + "-title", "aria-describedby": id + "-text" },
      el("h2", { id: id + "-title", text: tr("{site} says", { site: host || tr("This page") }) }),
      el("p", { id: id + "-text", text: String(args.text ?? "").slice(0, 10000) }),
      ...(input ? [input] : []),
      ...(check ? [el("label", {}, check, " " + args.checkLabel)] : []),
      el("div", { class: "buttons" }, ...(cancel ? [cancel] : []), ok));
    let node = el("div", { class: "pagedialog" }, card);

    return new Promise(resolve => {
      let listener;
      let finish = accepted => {
        if (!this.items.delete(node)) {
          return;
        }
        node.remove();
        try {
          browser.removeProgressListener(listener);
          browser.maybeLeaveModalState();
        } catch (e) {
          // the tab is already gone
        }
        args.ok = accepted;
        args.buttonNumClicked = accepted ? 0 : 1;
        if (accepted && input) {
          args.value = input.value;
        }
        if (check) {
          args.checked = check.checked;
        }
        if (browser === selected?.browser) {
          browser.focus();
          this.sync();
        }
        resolve(args);
      };
      // Leaving the page answers "Cancel".
      listener = {
        QueryInterface: ChromeUtils.generateQI(["nsIWebProgressListener", "nsISupportsWeakReference"]),
        onLocationChange(webProgress, request, location, flags) {
          if (webProgress.isTopLevel && !(flags & Ci.nsIWebProgressListener.LOCATION_CHANGE_SAME_DOCUMENT)) {
            finish(false);
          }
        },
      };
      browser.addProgressListener(listener, Ci.nsIWebProgress.NOTIFY_LOCATION);
      ok.addEventListener("click", () => finish(true));
      cancel?.addEventListener("click", () => finish(false));
      input?.addEventListener("keydown", e => {
        if (e.key === "Enter" && !e.isComposing) {
          e.preventDefault();
          finish(true);
        }
      });
      // Tab stays in the question: behind it is the page, which is waiting. Ctrl+L and
      // the other shortcuts still lead out.
      card.addEventListener("keydown", e => {
        if (e.key !== "Tab" || e.ctrlKey || e.altKey) {
          return;
        }
        let stops = [...card.querySelectorAll("input, button")];
        let i = stops.indexOf(document.activeElement);
        stops[(i + (e.shiftKey ? -1 : 1) + stops.length) % stops.length].focus();
        e.preventDefault();
      });
      // "listener" is held here too: the browser itself keeps only a weak reference.
      this.items.set(node, { browser, actor, finish, listener, focus: input || ok });
      $("content").append(node);
      browser.enterModalState();
      this.sync();
    });
  },

  has(browser) {
    return [...this.items.values()].some(d => d.browser === browser);
  },

  // Only the selected tab's dialog is on screen.
  sync() {
    let top = null;
    for (let [node, d] of this.items) {
      node.hidden = d.browser !== selected?.browser;
      if (!node.hidden) {
        top = d;
      }
    }
    if (top) {
      $("formpopup").hidePopup(); // a list under a field would lie over the question
      top.focus.focus();
    }
  },

  // The page that asked is gone.
  dismiss(actor) {
    for (let d of [...this.items.values()]) {
      if (d.actor === actor) {
        d.finish(false);
      }
    }
  },
};

// Registered before ui.js's shortcuts, so Esc closes the dialog without also stopping the page.
// The dialog goes when the key comes up: the engine, which leaves full screen on Esc, has
// to see the whole key press while the dialog still holds it.
for (let type of ["keydown", "keyup"]) {
  window.addEventListener(type, e => {
    let node = e.key === "Escape" && e.target.closest?.(".pagedialog");
    if (node) {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (type === "keyup") {
        ColdFoxDialogs.items.get(node)?.finish(false);
      }
    }
  }, true);
}

window.addEventListener("DOMContentLoaded", () => {
  try {
    ChromeUtils.registerWindowActor("Prompt", {
      parent: { esModuleURI: "resource:///modules/ColdFoxPromptParent.sys.mjs" },
      allFrames: true,
      safeForUntrustedWebProcess: true,
    });
  } catch (e) {
    // already registered by another window
  }
}, { once: true });

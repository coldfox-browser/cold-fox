/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

// Keyboard and screen reader support shared by Cold Fox's own UI: whether the person is
// working with keys or the pointer, focus in and out of menus and panels, announcements.

const FOCUSABLE = 'button:not(:disabled):not([tabindex="-1"]), input:not(:disabled), textarea, [tabindex="0"]';

// var, not const: files that are also tested on their own call it as globalThis.ColdFoxA11y?.
var ColdFoxA11y = {
  // Only then does opening a menu or panel move the focus into it: a pointer user's
  // caret stays where it is.
  byKeyboard: false,
  from: new WeakMap(), // panel -> what had the focus before it
  live: null,

  // Call right after showing a panel or menu.
  opened(panel, first) {
    let active = document.activeElement;
    if (!panel.contains(active)) {
      this.from.set(panel, active);
    }
    if (this.byKeyboard) {
      (first || panel.querySelector(FOCUSABLE) || panel).focus();
    }
  },

  // Call before hiding it: focus that was inside goes back to where it came from.
  closing(panel) {
    if (panel.contains(document.activeElement)) {
      this.back(this.from.get(panel));
    }
  },

  back(node) {
    if (node?.isConnected && node !== document.body && node !== document.documentElement && node.getClientRects().length) {
      node.focus();
    } else if (selected?.browser && !$("content").hidden) {
      selected.browser.focus();
    } else {
      $("urlbar").focus();
    }
  },

  // Up, Down, Home and End in a menu. True when the key was one of them.
  arrows(box, key) {
    let items = [...box.querySelectorAll("button:not(:disabled)")];
    let i = items.indexOf(document.activeElement);
    let next = {
      ArrowDown: () => (i + 1) % items.length,
      ArrowUp: () => (i <= 0 ? items.length : i) - 1,
      Home: () => 0,
      End: () => items.length - 1,
    }[key];
    if (!next) {
      return false;
    }
    items[next()]?.focus();
    return true;
  },

  // For lists that are rebuilt: call before, call what it returns after. The focused
  // control is found again by its data-key, or else by its place.
  keepFocus(box) {
    let active = document.activeElement;
    if (!active || active === box || !box.contains(active)) {
      return () => {};
    }
    let at = [...box.querySelectorAll(FOCUSABLE)].indexOf(active);
    let key = active.dataset.key;
    return () => {
      let now = [...box.querySelectorAll(FOCUSABLE)];
      let next = (key && now.find(n => n.dataset.key === key)) || now[Math.min(Math.max(at, 0), now.length - 1)];
      if (next) {
        next.focus();
      } else {
        box.tabIndex = -1;
        box.focus();
      }
    };
  },

  // Said by screen readers, not shown.
  announce(text) {
    if (this.live) {
      this.live.textContent = "";
      setTimeout(() => (this.live.textContent = text), 50);
    }
  },

  // The permission bar is painted or about to be hidden. F6 reaches it (see cyclePanes).
  permissionBar(bar, shown) {
    if (!shown) {
      this.closing(bar);
      return;
    }
    // A new question must not be allowed by the key press that answered the last one.
    if (bar.contains(document.activeElement)) {
      bar.querySelector(".perm-block").focus();
    }
    this.announce(tr("{question} Press F6 to answer.", { question: bar.querySelector("#perm-text").textContent }));
  },

  // Esc while the focus is in one of these closes it. The permission bar keeps waiting
  // for an answer: Esc only steps out of it.
  PANELS: {
    permbar: p => ColdFoxA11y.closing(p),
    hangbar: p => ColdFoxA11y.closing(p),
    pwbar: () => ColdFoxPasswords.hide(),
    secpanel: () => ColdFoxSecurity.closeCard(),
    dlpanel: () => ColdFoxDownloads.close(),
    devpanel: p => {
      ColdFoxA11y.closing(p);
      p.hidden = true;
    },
    bookmarks: p => {
      ColdFoxA11y.closing(p);
      p.hidden = true;
    },
    hist: () => escapeHistory(),
  },
};

window.addEventListener("keydown", () => (ColdFoxA11y.byKeyboard = true), true);
window.addEventListener("mousedown", () => (ColdFoxA11y.byKeyboard = false), true);

window.addEventListener("keydown", e => {
  if (e.key !== "Escape" || !document.getElementById("ctxmenu").hidden || e.target.classList?.contains("bm-name")) {
    return;
  }
  let panel = e.target.closest?.("#permbar, #hangbar, #pwbar, #secpanel, #dlpanel, #devpanel, #bookmarks, #hist");
  if (panel) {
    e.preventDefault();
    e.stopImmediatePropagation();
    ColdFoxA11y.PANELS[panel.id](panel);
  }
}, true);

// Text that acts as a button or link (role and tabindex, marked data-press).
window.addEventListener("keydown", e => {
  if ((e.key === "Enter" || e.key === " ") && !e.ctrlKey && !e.altKey && e.target.hasAttribute?.("data-press")) {
    e.preventDefault();
    e.target.click();
  }
});

window.addEventListener("DOMContentLoaded", () => {
  const live = document.getElementById("a11y-live");
  ColdFoxA11y.live = live;

  // Icon buttons are named by their tooltip, which changes with what they show.
  const names = new MutationObserver(list => {
    for (let { target, attributeName } of list) {
      if (attributeName === "title" && target.localName === "button") {
        target.setAttribute("aria-label", target.title);
      } else if (attributeName === "on" && target.hasAttribute("aria-pressed")) {
        target.setAttribute("aria-pressed", String(target.hasAttribute("on")));
      }
    }
  });
  for (let id of ["toolbar", "winctl"]) {
    names.observe(document.getElementById(id), { subtree: true, attributes: true, attributeFilter: ["title", "on"] });
  }

  // The address bar and its suggestions, as a combo box.
  let suggest = document.getElementById("suggest");
  let urlbar = document.getElementById("urlbar");
  new MutationObserver(() => {
    urlbar.setAttribute("aria-expanded", String(!suggest.hidden));
    if (suggest.hidden) {
      urlbar.removeAttribute("aria-activedescendant");
    }
  }).observe(suggest, { attributes: true, attributeFilter: ["hidden"] });
}, { once: true });

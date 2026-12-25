/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

// The interface language. English is written in the code and is the fallback; another
// language is one catalogue, lang/<code>.js, keyed by the English text (docs/localization.md).
//
// Text that stands as it is (markup, labels, tooltips) is translated in the window after it
// is written, so the code that writes it does not change. Text put together from parts, and
// text that never reaches the window (system dialogs, file names), goes through tr().

var ColdFoxL10n = {
  // One line per language: [code, its own name]. The words are in lang/<code>.js.
  LANGUAGES: [["en", "English"], ["pl", "Polski"]],
  PREF: "coldfox.language", // "" follows Windows

  lang: "en",
  locale: "en-US", // for dates and numbers
  words: null, // the catalogue; null in English
  rules: null,

  ATTRIBUTES: ["title", "aria-label", "aria-description", "aria-valuetext", "placeholder", "label"],

  // Elements whose own text and attributes are the person's, a page's or an extension's.
  // What is inside them is looked at as usual.
  USER: [
    "title", ".tab", ".tab .title", "#suggest .t", "#suggest .u", "#formpopup .t", "#formpopup .u",
    "#bookmarks-list .t", "#bookmarks-list .u", "#hist-list .t", "#hist-list .u", "#ts-list .t", "#ts-list .u",
    ".tile", ".tile > *", ".wx .sub", ".dlname", ".pwwho > *", ".pwedit > b", ".pw-account",
    ".extact", ".extact > *", "#extpopup", "#extsb-title", "#extsb-icon > *", ".extinfo > b", ".pext .ptext > b",
    ".pagedialog p", ".le-url", "#crash-url", "#secpanel dd", ".devtree", ".devtree *", ".devline:not(.err)",
    "[data-raw]",
  ].join(),

  seen: new WeakMap(), // node -> { slot: { english, shown } }, to switch back and forth
  observer: null,

  // The catalogue language for a chosen code ("" for none) and the Windows one.
  pick(chosen, system) {
    let known = code => this.LANGUAGES.some(([c]) => c === code);
    let base = String(system || "").split("-")[0].toLowerCase();
    return known(chosen) ? chosen : known(base) ? base : "en";
  },

  use(lang, words) {
    this.lang = words ? lang : "en";
    this.locale = words ? lang : "en-US";
    this.words = words || null;
    this.rules = words ? new Intl.PluralRules(lang) : null;
  },

  // Reads the choice and loads its catalogue.
  load() {
    let lang = "en";
    let words = null;
    try {
      // the engine's own tests and benchmarks expect English unless told otherwise
      let testing = Services.env.exists("COLDFOX_AUTOTEST") || Services.env.exists("COLDFOX_BENCH");
      let system = testing ? "en" : Services.prefs.getStringPref("intl.locale.requested", "") ||
        Cc["@mozilla.org/intl/ospreferences;1"].getService(Ci.mozIOSPreferences).systemLocales[0];
      lang = this.pick(Services.prefs.getStringPref(this.PREF, ""), system);
      if (lang !== "en") {
        let catalogue = {}; // the file puts its words here
        Services.scriptloader.loadSubScript("chrome://coldfox/content/lang/" + lang + ".js", catalogue);
        words = catalogue.words;
      }
    } catch (e) {
      console.error(e); // English
    }
    this.use(lang, words);
  },

  entry(text) {
    return this.words && Object.hasOwn(this.words, text) ? this.words[text] : null;
  },

  // The text in the chosen language, {name} filled from vars. An entry with plural forms
  // is picked by vars.n.
  tr(text, vars) {
    let out = this.entry(text) ?? text;
    if (typeof out !== "string") {
      out = out[this.rules.select(vars.n)] ?? out.other ?? text;
    }
    return vars ? out.replace(/\{(\w+)\}/g, (m, name) => (Object.hasOwn(vars, name) ? String(vars[name]) : m)) : out;
  },

  // For a sentence a module has already put together: from("Code 3 failed", "Code {n} failed").
  from(text, template) {
    let pattern = template.replace(/[.*+?^$()|[\]\\]/g, "\\$&").replace(/\{(\w+)\}/g, "(?<$1>.+)");
    let match = new RegExp("^" + pattern + "$").exec(text);
    return match ? this.tr(template, match.groups) : this.tr(text);
  },

  // What an extension asks to be allowed (ExtManager's lines).
  permissionLines(lines) {
    return lines.map(line => this.from(line, "Access data on {site}"));
  },

  // "1.5" as the language writes it.
  decimal(number) {
    return this.words ? String(number).replace(".", new Intl.NumberFormat(this.locale).format(1.5)[1]) : String(number);
  },

  // ---------- the window ----------
  // A whole text or attribute, with the space around it kept.
  say(english) {
    let [, before, text, after] = /^(\s*)([\s\S]*?)(\s*)$/.exec(english);
    let out = this.entry(text);
    return typeof out === "string" ? before + out + after : english;
  },

  paint(node, slot, value, write) {
    let record = this.seen.get(node)?.[slot];
    // our own translation, met again: start from the English it came from
    let english = record && record.shown === value ? record.english : value;
    let shown = this.say(english);
    if (shown !== english) {
      let slots = this.seen.get(node) || {};
      slots[slot] = { english, shown };
      this.seen.set(node, slots);
    }
    if (shown !== value) {
      write(shown);
    }
  },

  attribute(element, name) {
    let value = element.getAttribute(name);
    if (value && !element.matches(this.USER)) {
      this.paint(element, name, value, v => element.setAttribute(name, v));
    }
  },

  walk(node) {
    if (node.nodeType === 3) {
      let parent = node.parentNode;
      if (parent && node.data.trim() && !parent.matches(this.USER) && !/^(script|style|textarea)$/.test(parent.localName)) {
        this.paint(node, "text", node.data, v => (node.data = v));
      }
    } else if (node.nodeType === 1) {
      for (let name of this.ATTRIBUTES) {
        this.attribute(node, name);
      }
      for (let child of node.childNodes) {
        this.walk(child);
      }
    }
  },

  changed(records) {
    for (let record of records) {
      if (record.type === "childList") {
        record.addedNodes.forEach(node => this.walk(node));
      } else if (record.type === "characterData") {
        this.walk(record.target);
      } else {
        this.attribute(record.target, record.attributeName);
      }
    }
  },

  // Brings the whole window to the chosen language, and keeps it there.
  apply(win) {
    let root = win.document.documentElement;
    this.observer?.disconnect();
    this.observer = null;
    this.walk(root);
    root.setAttribute("lang", this.lang);
    // text that main.css writes itself
    for (let [name, text] of [["--l10n-private", "Private"], ["--l10n-private-note", "Private window. Cold Fox keeps no history, tabs or new passwords from here, and cookies are forgotten when the last private window closes. Downloads and bookmarks you make stay. Sites and your network can still see you."]]) {
      if (this.words) {
        root.style.setProperty(name, JSON.stringify(this.tr(text)));
      } else {
        root.style.removeProperty(name);
      }
    }
    if (this.words) {
      this.observer = new win.MutationObserver(records => this.changed(records));
      this.observer.observe(root, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: this.ATTRIBUTES });
    }
  },

  // The engine's own "are you sure?" windows: the caller translates the question. A button
  // the caller did not name gets its "OK" or "Cancel" from the engine's Fluent file, later
  // than this runs and in English, so it is taken over here.
  dialogButtons(dialogWindow) {
    let dialog = dialogWindow.document?.querySelector("dialog");
    for (let [which, english] of [["accept", "OK"], ["cancel", "Cancel"]]) {
      let button = dialog?.getButton(which);
      if (button?.getAttribute("data-l10n-id") === "dialog-button-" + which) {
        button.removeAttribute("data-l10n-id");
        button.label = this.tr(english);
      }
    }
  },

  // Another language was chosen: what is on screen is rewritten, what was put together
  // from parts is drawn again.
  switched(win) {
    this.load();
    this.apply(win);
    if (typeof tabs !== "undefined") {
      tabs.forEach(tab => (tab.shownTitle = null));
      ColdFoxDownloads._layout = null;
      ColdFoxSecurity.shownError = "";
      ColdFoxExtSidebar.painted = "";
      if ($("prefs").firstChild) {
        Prefs.render();
      }
      if (homeTab) {
        Home.show(false);
      }
      refresh();
    }
  },

  init(win) {
    this.load();
    const chosen = () => this.switched(win);
    const dialogs = subject => this.words && this.dialogButtons(subject);
    Services.prefs.addObserver(this.PREF, chosen);
    Services.obs.addObserver(dialogs, "common-dialog-loaded");
    win.addEventListener("unload", () => {
      Services.prefs.removeObserver(this.PREF, chosen);
      Services.obs.removeObserver(dialogs, "common-dialog-loaded");
    }, { once: true });
    // this script runs before the others, so it sees everything they write
    win.addEventListener("DOMContentLoaded", () => this.apply(win), { once: true });
  },
};

function tr(text, vars) {
  return ColdFoxL10n.tr(text, vars);
}

// in the window only: tests load this file for tr() alone
if (typeof Services !== "undefined" && typeof window !== "undefined" && window.addEventListener && Services.obs?.addObserver) {
  ColdFoxL10n.init(window);
}

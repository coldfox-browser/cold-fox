/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// The translations: every text a person can see has a Polish entry, entries are whole,
// and the translator picks the language and the form and leaves people's own text alone.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { literals, markupStrings, sourceFiles, uiStrings } from "./lib/ui-strings.mjs";

const read = name => fs.readFileSync(new URL("../content/" + name, import.meta.url), "utf8");
// the file assigns this.words, as it does on the object the browser loads it into
const catalogue = code => vm.runInNewContext(read("lang/" + code + ".js") + "\nthis.words;", {});

function load(globals = {}) {
  let context = vm.createContext({ Intl, console, ...globals });
  vm.runInContext(read("l10n.js") + "\nthis.l10n = ColdFoxL10n;", context);
  return context.l10n;
}
const LANGUAGES = [...load().LANGUAGES].map(([code]) => code).filter(code => code !== "en");
const holes = text => [...new Set(text.match(/\{\w+\}/g))].sort();

for (let code of LANGUAGES) {
  let words = catalogue(code);
  // the text as it stands, or without the space around it (how the window is matched)
  let has = text => Object.hasOwn(words, text) || Object.hasOwn(words, text.trim());

  test(code + ": every text in the window's markup has an entry", () => {
    assert.deepEqual(markupStrings().filter(text => !has(text)), []);
  });

  test(code + ": every text in the scripts has an entry", () => {
    let missing = sourceFiles().flatMap(file => uiStrings(file).filter(text => !has(text)).map(text => file + ": " + JSON.stringify(text)));
    assert.deepEqual(missing, [], "add these to content/lang/" + code + ".js (or, if nobody sees them, to tests/lib/ui-strings.mjs)");
  });

  test(code + ": entries keep the placeholders and have every plural form", () => {
    let forms = new Set();
    let rules = new Intl.PluralRules(code);
    for (let n = 0; n < 200; n++) {
      forms.add(rules.select(n));
    }
    for (let [english, entry] of Object.entries(words)) {
      let plural = typeof entry === "object";
      if (plural) {
        assert.deepEqual([...forms].filter(form => !entry[form]), [], english);
      }
      for (let text of plural ? Object.values(entry) : [entry]) {
        assert.deepEqual(holes(text), holes(english), english + " -> " + text);
      }
    }
  });

  test(code + ": no key is written twice", () => {
    let keys = literals(read("lang/" + code + ".js")).filter(l => l.after.startsWith(":") && /(\{|,|\/\/[^\n]*)\s*$/.test(l.before)).map(l => l.value);
    assert.equal(keys.length, Object.keys(words).length);
  });
}

test("a catalogue is read from the object it is loaded into, as the engine's script loader does it", () => {
  let asked = "";
  let l10n = load({
    Services: {
      env: { exists: () => false },
      prefs: { getStringPref: (name, def) => (name === "coldfox.language" ? "pl" : def) },
      scriptloader: {
        loadSubScript(url, target) {
          asked = url;
          vm.runInContext("(function () {" + read("lang/pl.js") + "}).call(target)", vm.createContext({ target }));
        }, // returns nothing, as the engine's does here
      },
    },
    Cc: { "@mozilla.org/intl/ospreferences;1": { getService: () => ({ systemLocales: ["en-GB"] }) } },
    Ci: {},
  });
  l10n.load();
  assert.equal(asked, "chrome://coldfox/content/lang/pl.js");
  assert.equal(l10n.lang + " " + l10n.tr("Back"), "pl Wstecz");
});

test("the extractor sees what it has to", () => {
  let found = uiStrings("content/ui.js");
  for (let text of ["Pin tab", "Play", "Pause", "Search for \u201c{text}\u201d", "playing sound"]) {
    assert.ok(found.includes(text), text);
  }
});

test("the language follows Windows until one is chosen", () => {
  let l10n = load();
  assert.equal(l10n.pick("", "pl-PL"), "pl");
  assert.equal(l10n.pick("", "de-DE"), "en");
  assert.equal(l10n.pick("en", "pl-PL"), "en");
  assert.equal(l10n.pick("pl", "en-GB"), "pl");
  assert.equal(l10n.pick("xx", "pl"), "pl");
});

test("Polish plurals have three forms, and English is what the code says", () => {
  let l10n = load();
  assert.equal(l10n.tr("{count} pages", { n: 5, count: "5" }), "5 pages");
  l10n.use("pl", catalogue("pl"));
  let pages = n => l10n.tr("{count} pages", { n, count: String(n) });
  assert.deepEqual([1, 2, 5, 12, 22, 25].map(pages), ["1 strona", "2 strony", "5 stron", "12 stron", "22 strony", "25 stron"]);
  assert.equal(l10n.tr("Saved: {name}", { name: "a{b}$&.png" }), "Zapisano: a{b}$&.png");
  assert.equal(l10n.tr("constructor"), "constructor");
  assert.equal(l10n.from("Install failed (code -3).", "Install failed (code {code})."), "Instalacja nieudana (kod -3).");
  assert.deepEqual([...l10n.permissionLines(["Access data on example.com", "Read the clipboard"])],
    ["Mieć dostęp do danych na example.com", "Czytać schowek"]);
  assert.equal(l10n.decimal("1.5"), "1,5");
});

// Just enough of an element for the translator.
function element(localName, attributes = {}, ...children) {
  let e = {
    nodeType: 1,
    localName,
    attributes,
    childNodes: [],
    getAttribute: name => e.attributes[name] ?? null,
    setAttribute: (name, value) => (e.attributes[name] = value),
    // the selectors used here: ".class"
    matches: selectors => selectors.split(",").some(s => s === "." + e.attributes.class),
  };
  e.childNodes = children.map(child => (typeof child === "string" ? { nodeType: 3, data: child, parentNode: e } : Object.assign(child, { parentNode: e })));
  return e;
}

test("the window's text is translated, people's own text is not, and it goes back to English", () => {
  let l10n = load();
  let button = element("button", { title: "Reload", "aria-label": "Reload" }, "\n   Close tab ");
  let title = element("span", { class: "t" }, "Settings");
  // ".t" alone is only a person's text inside some lists: use a selector that always is
  let download = element("b", { class: "dlname", title: "Downloads" }, "Settings");
  let root = element("div", {}, button, title, download);

  l10n.use("pl", catalogue("pl"));
  l10n.walk(root);
  l10n.walk(root); // a second look changes nothing
  assert.deepEqual(button.attributes, { title: "Odśwież", "aria-label": "Odśwież" });
  assert.equal(button.childNodes[0].data, "\n   Zamknij kartę ");
  assert.equal(download.childNodes[0].data, "Settings");
  assert.equal(download.attributes.title, "Downloads");
  assert.equal(title.childNodes[0].data, "Ustawienia");

  l10n.use("en", null);
  l10n.walk(root);
  assert.deepEqual(button.attributes, { title: "Reload", "aria-label": "Reload" });
  assert.equal(button.childNodes[0].data, "\n   Close tab ");
  assert.equal(title.childNodes[0].data, "Settings");
});

test("the buttons the engine would label itself are labelled here; named ones are left", () => {
  let l10n = load();
  l10n.use("pl", catalogue("pl"));
  let button = attributes => ({
    attributes,
    getAttribute: name => attributes[name] ?? null,
    removeAttribute: name => delete attributes[name],
  });
  // as the engine has them when the window says it has loaded: no label yet
  let buttons = { accept: button({ "data-l10n-id": "dialog-button-accept" }), cancel: button({}) };
  buttons.cancel.label = "Zostań";
  l10n.dialogButtons({ document: { querySelector: () => ({ getButton: which => buttons[which] }) } });
  assert.equal(buttons.accept.label, "OK");
  assert.deepEqual(buttons.accept.attributes, {});
  assert.equal(buttons.cancel.label, "Zostań");
});

test("every script that calls tr() runs after l10n.js, and the catalogues ship", () => {
  let html = read("main.xhtml");
  let order = [...html.matchAll(/content\/([\w-]+)\.js"/g)].map(m => m[1]);
  assert.ok(order.indexOf("l10n") >= 0 && order.indexOf("l10n") <= 2, order.join());
  assert.match(read("jar.mn"), /content\/coldfox\/l10n\.js\s/);
  assert.match(read("jar.mn"), /content\/coldfox\/lang\/\s+\(lang\/\*\.js\)/);
  assert.deepEqual(fs.readdirSync(new URL("../content/lang/", import.meta.url)).sort(), LANGUAGES.map(c => c + ".js").sort());
});

/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Finds the text a person can see in Cold Fox's own sources, for tests/l10n.test.mjs.
// It reads string literals, not a syntax tree: anything that reads like a sentence or a
// label counts, plus whatever is handed to a place that is always shown.

import fs from "node:fs";

const root = new URL("../../", import.meta.url);

// Test drivers, extension API errors (for extension authors), what agents and the
// terminal read, word lists and the names of other browsers (import.js). Everything else
// in content/ and components/ is scanned, so a new file is covered without being listed.
const NOT_UI = /^(content\/(autotest|bench|reader-process|import|ext-coldfox[\w-]*)\.js|components\/(Agent\w*|Context\w*|ColdFoxGlue|ColdFoxIcon\w*|ExtMenus|SpellCheck|Store|ExtBridge|SafeFile)\.sys\.mjs)$/;

export const sourceFiles = () => ["content", "components"]
  .flatMap(dir => fs.readdirSync(new URL(dir, root)).filter(n => /\.(js|mjs)$/.test(n)).map(n => dir + "/" + n))
  .filter(name => !NOT_UI.test(name));

const REGEX_MAY_FOLLOW = /(^|[(,=:[!&|?{};+\-*%<>~^]|\b(return|typeof|case|of|in))\s*$/;
const ESCAPES = { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f", v: "\v", 0: "\0" };

// Every string literal with the code in front of it.
export function literals(code) {
  let found = [];
  let before = ""; // the code so far, comments left out, literals as ""
  let i = 0;
  while (i < code.length) {
    let c = code[i];
    if (c === "/" && code[i + 1] === "/") {
      i = (code.indexOf("\n", i) + 1 || code.length + 1) - 1;
    } else if (c === "/" && code[i + 1] === "*") {
      i = (code.indexOf("*/", i + 2) + 2) || code.length;
    } else if (c === "/" && REGEX_MAY_FOLLOW.test(before.slice(-20))) {
      let inClass = false;
      for (i++; i < code.length && (inClass || code[i] !== "/") && code[i] !== "\n"; i++) {
        if (code[i] === "\\") {
          i++;
        } else {
          inClass = code[i] === "[" || (inClass && code[i] !== "]");
        }
      }
      i++;
      before += "0";
    } else if (c === '"' || c === "'" || c === "`") {
      let value = "";
      let start = i;
      for (i++; i < code.length && code[i] !== c; i++) {
        if (code[i] !== "\\") {
          value += code[i];
          continue;
        }
        let next = code[++i];
        if (next === "u" || next === "x") {
          let hex = next === "x" ? code.slice(i + 1, i + 3) : code[i + 1] === "{" ? code.slice(i + 2, code.indexOf("}", i)) : code.slice(i + 1, i + 5);
          value += String.fromCodePoint(parseInt(hex, 16));
          i += next === "x" ? 2 : code[i + 1] === "{" ? hex.length + 2 : 4;
        } else {
          value += ESCAPES[next] ?? next;
        }
      }
      i++;
      let line = code.slice(code.lastIndexOf("\n", start) + 1, start);
      found.push({ value, before: before.slice(-80), line, after: code.slice(i, i + 3) });
      before += '""';
    } else {
      before += c;
      i++;
    }
  }
  return found;
}

// Handed to one of these, a string is on screen whatever it looks like.
const SHOWN = new RegExp([
  /\btr\($/, // every call of the translator must have an entry
  // also either side of "? :" in these places
  /\b(text|title|label|hint|placeholder|said): ([^,;{}]*[?:] )?$/,
  /""(aria-label)?"": $/,
  /\.(textContent|title|placeholder) = ([^;{}]*[?:] )?$/,
  /\b(showToast|announce|sHeading|sGroup|sButton|sToggle|sInput)\($/,
  /\bthis\.(section|button|row|input|bar)\($/,
].map(r => r.source).join("|"));

// Looks like words for a person: "Save", "Not now", "files left".
const PROSE = /^[^A-Za-z]{0,3}[A-Z][a-z]+(\.\.\.|…|[.:?!])?$|^[^<>{}=]*\b[A-Za-z]{2,} [a-z]{2,}\b/;
const NEVER_SHOWN = /console\.\w+\(|\bdump\(|\.__ptlog|__popupErr/;
const CLASS_NAMES = /\bclass: ([^,{}]*[?:+] )?$/;
const CODE = /^(https?:|chrome:|resource:|about:|moz-|coldfox[.:]|@|#|\.|\[|<|%|\\)|^[a-z0-9_.:-]+$|[a-z]\(\)|=no,|^--/;
// Key names, shortcuts, names of things, what a list is for the agent, and errors no one reads.
const NOT_TEXT = new Set(["use strict", "Escape", "Enter", "Tab", "Home", "End", "Shift", "Ctrl", "Aa", "Cold Fox", "English", "Polski",
  "!important", "Cold Fox \u00d7 Vexocode", "Gecko", "Prompt", "Mozilla Save to PDF", "Popups open as tabs", "no page size", "no picture", "not a list of sites",
  "https://example.com", "addons.mozilla.org", "Access data on", "Install failed (code",
  "claude mcp add --transport http cold-fox", "settings", "web", "start page", "no such tab", "that tab crashed", "that tab is asleep",
  "that tab is not loaded yet", "that tab is a Cold Fox page, not a website", "only websites can be read", "the page is not ready",
  "the page did not answer", "the active tab is not a website",
  "This page has a password field, so its content is hidden. You can allow this in Cold Fox Settings, AI agent.",
  "This page has a password field, so it cannot be captured. You can allow this in Cold Fox Settings, AI agent."]);
const SHORTCUT = /^((Ctrl|Alt|Shift)\+.{1,9}(\+.{1,9})?|F\d+)$/;

export function uiStrings(file) {
  let out = new Set();
  for (let { value, before, line } of literals(fs.readFileSync(new URL(file, root), "utf8"))) {
    let text = value.trim();
    if (!/\p{L}/u.test(text) || NEVER_SHOWN.test(line) || CLASS_NAMES.test(before) || NOT_TEXT.has(text) || SHORTCUT.test(text)) {
      continue;
    }
    if (SHOWN.test(before) ? !/^[\p{L}\p{N}_-]*[_-][\p{L}\p{N}_-]*$/u.test(text) : PROSE.test(text) && !CODE.test(text)) {
      out.add(value);
    }
  }
  return [...out];
}

// The window's markup: text between tags and the attributes that are read out or shown.
export function markupStrings() {
  let html = fs.readFileSync(new URL("content/main.xhtml", root), "utf8")
    .replace(/<\?xml[^>]*>|<!--[\s\S]*?-->|<title>[^<]*<\/title>/g, "");
  let decode = s => s.replace(/&#x([0-9a-f]+);|&#(\d+);/gi, (m, hex, dec) => String.fromCodePoint(hex ? parseInt(hex, 16) : Number(dec))).replace(/&amp;/g, "&");
  let out = [...html.matchAll(/\b(?:title|aria-label|placeholder)="([^"]+)"/g)].map(m => m[1]);
  out.push(...[...html.matchAll(/>([^<>]+)</g)].map(m => m[1].trim()));
  return [...new Set(out.map(decode).filter(s => /\p{L}{2}/u.test(s) && !NOT_TEXT.has(s)))];
}

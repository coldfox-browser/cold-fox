/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// The styles pane of the developer panel: which declaration is marked as overridden, how
// the outline's lines find their elements again, and that nothing stays behind on the page.
// The engine is a stand-in here; what it really returns is checked in the built browser.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { DevStyles, physical, splitDeclarations } from "../components/DevStyles.sys.mjs";

const read = name => fs.readFileSync(new URL("../" + name, import.meta.url), "utf8");
const weak = node => ({ get: () => node });

const SHORTHANDS = {
  margin: ["margin-top", "margin-right", "margin-bottom", "margin-left"],
};
const INHERITED = new Set(["color", "font-family"]);

globalThis.Cu = { getWeakReference: weak };
globalThis.ChromeUtils = { getClassName: rule => rule.kind };
globalThis.InspectorUtils = {
  getMatchingCSSRules: element => element.rules,
  getSubpropertiesForCSSProperty: name => SHORTHANDS[name] || [name],
  isInheritedProperty: (doc, name) => INHERITED.has(name),
  getRuleLine: rule => rule.line,
  getRelativeRuleLine: rule => rule.line,
};

function page() {
  let shown = new Set(); // highlights on the page
  let listeners = new Set();
  let view = {
    getComputedStyle: () => ({ length: 0, getPropertyValue: name => ({ "writing-mode": "horizontal-tb", direction: "ltr" })[name] || "" }),
    addEventListener: type => listeners.add(type),
    removeEventListener: type => listeners.delete(type),
  };
  let doc = {
    defaultView: view,
    createElementNS: () => ({ style: { setProperty() {} } }),
    insertAnonymousContent() {
      let content = { root: { appendChild() {} } };
      shown.add(content);
      return content;
    },
    removeAnonymousContent: content => shown.delete(content),
  };
  let element = (localName, rules, parent = null) => ({
    nodeType: 1, localName, id: "", rules, isConnected: true, ownerDocument: doc,
    flattenedTreeParentNode: parent, getAttribute: () => null, getClientRects: () => [],
  });
  return { element, shown, listeners };
}

const sheet = (mode = "author") => ({ parsingMode: mode, href: null, constructed: false, ownerRule: null });
const rule = (selectorText, cssText, more = {}) => ({ kind: "CSSStyleRule", selectorText, style: { cssText }, parentRule: null, parentStyleSheet: sheet(), line: 1, ...more });
const layer = name => ({ kind: "CSSLayerBlockRule", name, parentRule: null, parentStyleSheet: sheet() });
const pick = element => DevStyles.receive({ outline: [weak(element)] }, { op: "pick", line: 0 });
// "selector name" of every declaration marked as overridden
const over = data => data.rules.flatMap(r => r.decls.filter(d => d.over).map(d => r.selector + " " + d.name));

test("declarations are split outside quotes and brackets, with their importance", () => {
  assert.deepEqual(splitDeclarations(`content: "a;b:c"; background: url("x;y") !important; --o: { a: 1; }; color: red;`), [
    { name: "content", value: `"a;b:c"`, important: false },
    { name: "background", value: `url("x;y")`, important: true },
    { name: "--o", value: "{ a: 1; }", important: false },
    { name: "color", value: "red", important: false },
  ]);
});

test("logical properties stand for the physical ones of the writing mode", () => {
  assert.equal(physical("margin-inline-start"), "margin-left");
  assert.equal(physical("margin-inline-start", "horizontal-tb", "rtl"), "margin-right");
  assert.equal(physical("padding-block-end", "vertical-rl"), "padding-left");
  assert.equal(physical("border-inline-end-color"), "border-right-color");
  assert.equal(physical("inset-block-start"), "top");
  assert.equal(physical("min-inline-size", "vertical-lr"), "min-height");
  assert.equal(physical("border-start-end-radius"), "border-top-right-radius");
  assert.equal(physical("border-top-left-radius"), "border-top-left-radius");
  assert.equal(physical("color"), "color");
});

test("a later rule wins, a shorthand can be overridden in part, the browser's rules count least", () => {
  let { element } = page();
  let data = pick(element("div", [
    rule("div", "color: black; display: block;", { parentStyleSheet: sheet("agent") }),
    rule(".a", "margin: 4px; color: red;"),
    rule("#b", "margin-inline-start: 9px; color: blue;"),
  ]));
  assert.deepEqual(data.rules.map(r => r.selector), ["#b", ".a", "div"]);
  assert.deepEqual(over(data), [".a color", "div color"]);
  let margin = data.rules[1].decls[0];
  assert.deepEqual([margin.over, margin.partly], [false, ["margin-left"]]);
});

test("!important beats order, and among layers the earlier one wins", () => {
  let { element } = page();
  let inLayer = (selector, css, l) => rule(selector, css, { parentRule: l });
  let data = pick(element("div", [
    rule("div", "display: block;", { parentStyleSheet: sheet("agent") }), // listed first, in no layer
    inLayer("#first", "color: blue !important; width: 1px;", layer("base")),
    inLayer("#second", "color: green !important; width: 2px;", layer("theme")),
    rule("#none", "color: red !important;"),
    { declarationOrigin: "style-attribute", style: { cssText: "height: 1px;" } },
  ]));
  assert.deepEqual(over(data), ["#none color", "#second color", "#first width"]);
  assert.deepEqual(data.rules.find(r => r.selector === "#first").context, ["@layer base"]);
});

test("only inherited properties come from ancestors, and the closest one wins", () => {
  let { element } = page();
  let body = element("body", [rule("body", "color: maroon; font-family: serif; margin: 0px;")]);
  let outer = element("section", [rule("section", "color: teal; margin: 1px;")], body);
  let data = pick(element("p", [rule("p", "margin: 2px;")], outer));
  assert.deepEqual(data.rules.map(r => [r.from, r.selector, r.decls.map(d => d.name)]), [
    [null, "p", ["margin"]],
    ["section", "section", ["color"]],
    ["body", "body", ["color", "font-family"]],
  ]);
  assert.deepEqual(over(data), ["body color"]);
});

test("closing takes the highlight, its listeners and the remembered lines away", () => {
  let { element, shown, listeners } = page();
  let target = element("p", []);
  let actor = { outline: [weak(target)] };
  DevStyles.receive(actor, { op: "highlight", line: 0 });
  DevStyles.receive(actor, { op: "highlight", line: 0 });
  assert.equal(shown.size, 1);
  assert.deepEqual([...listeners].sort(), ["pagehide", "resize", "scroll"]);
  DevStyles.receive(actor, { op: "clear" });
  assert.deepEqual([shown.size, listeners.size, actor.outline], [0, 0, null]);

  actor.outline = [weak(target)];
  DevStyles.receive(actor, { op: "highlight", line: 0 });
  target.isConnected = false;
  assert.deepEqual(DevStyles.receive(actor, { op: "pick", line: 0 }), { gone: true });
  assert.equal(shown.size, 0);
});

test("leaving the Elements tab tells the page to clear", () => {
  let sent = [];
  let context = vm.createContext({ $: () => ({ removeAttribute() {} }) });
  vm.runInContext(read("content/devstyles.js"), context);
  let pane = context.ColdFoxDevStyles;
  pane.actor = { sendAsyncMessage: (name, data) => sent.push([name, data.op]) };
  pane.sync("elements");
  assert.deepEqual(sent, []);
  pane.sync("console");
  assert.deepEqual([sent, pane.actor], [[["styles", "clear"]], null]);
});

test("the outline has one line per element, and remembers which", () => {
  let context = vm.createContext({
    JSWindowActorChild: class {},
    ChromeUtils: { defineESModuleGetters() {}, defineLazyGetter() {} },
    Cu: { getWeakReference: weak },
  });
  vm.runInContext(read("components/ContextChild.sys.mjs").replace("export class", "globalThis.Child = class"), context);
  let node = (localName, text, children = []) => ({ localName, id: "", className: "", children, childNodes: text ? [{ nodeType: 3, textContent: text }] : [] });
  let last = node("b", "end");
  let elements = [node("p", "first\nsecond\n third"), last];
  let actor = new context.Child();
  actor.document = { documentElement: node("body", "", elements) };
  let lines = actor.domOutline(false).split("\n");
  assert.deepEqual(lines, ["<body>", "  <p> first second third", "  <b> end"]);
  assert.equal(actor.outline[2].get(), last);
});

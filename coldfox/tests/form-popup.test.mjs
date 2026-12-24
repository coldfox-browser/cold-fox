/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// The list under a form field. Run with: node --test coldfox/tests/

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const read = path => fs.readFileSync(new URL(path, import.meta.url), "utf8");

// Just enough of an element for formpopup.js.
class Node extends EventTarget {
  constructor(attributes = {}, children = []) {
    super();
    this.attributes = new Map(Object.entries(attributes));
    this.children = children;
    this.style = {};
    this.textContent = attributes.text || "";
    this.offsetWidth = 280;
    this.offsetHeight = 100;
  }
  hasAttribute(name) { return this.attributes.has(name); }
  toggleAttribute(name, on) { on ? this.attributes.set(name, "") : this.attributes.delete(name); }
  replaceChildren(...children) { this.children = children; }
  scrollIntoView() {}
}

function popup(entries) {
  let box = new Node();
  let picked = [];
  let window = { mozInnerScreenX: 100, mozInnerScreenY: 50, addEventListener: (type, init) => (window.ready = init) };
  vm.runInNewContext(read("../content/formpopup.js"), {
    window,
    document: { getElementById: () => box },
    el: (tag, attributes, ...children) => new Node(attributes, children),
    DOMRect: class { constructor(x, y, width, height) { Object.assign(this, { x, y, width, height, left: x, top: y, right: x + width, bottom: y + height }); } },
    CustomEvent: Event,
    URL,
  });
  window.ready();
  box.view = {
    matchCount: entries.length,
    getStyleAt: i => entries[i].style || "",
    getLabelAt: i => entries[i].label,
    getValueAt: i => entries[i].value,
    getCommentAt: i => entries[i].comment || "",
    handleEnter: () => picked.push(box.selectedIndex),
  };
  box.setConstraintRect({ x: 100, y: 50, width: 800, height: 600 });
  box.openPopupAtScreenRect("after_start", 140, 90, 280, 30);
  box.invalidate();
  return { box, picked };
}

const login = (label, password) => ({ style: "loginWithOrigin", label, value: password,
  comment: JSON.stringify({ fillMessageData: { origin: "https://bank.example" } }) });
const texts = box => box.children.map(row => row.children.map(span => span.textContent));

test("a saved login shows its name and site, never the password", () => {
  let { box } = popup([login("anna", "secret")]);
  assert.deepEqual(texts(box), [["anna", "bank.example"]]);
});

test("nothing is picked until the person picks, and the warning cannot be", () => {
  let { box, picked } = popup([{ style: "insecureWarning", label: "Not secure" }, login("anna", "a"), login("bob", "b")]);
  assert.equal(box.selectedIndex, -1);
  box.selectBy(false, false);
  assert.equal(box.selectedIndex, 1);
  box.selectBy(false, false);
  box.selectBy(false, false); // past the end
  assert.equal(box.selectedIndex, -1);
  box.selectBy(true, false);
  assert.equal(box.selectedIndex, 2);
  box.selectedIndex = 0;
  assert.equal(box.selectedIndex, -1);
  box.children[0].dispatchEvent(Object.assign(new Event("click"), { button: 0 }));
  assert.deepEqual(picked, []);
  box.children[2].dispatchEvent(Object.assign(new Event("click"), { button: 0 }));
  assert.deepEqual(picked, [2]);
});

test("closing lets the engine read what was picked, then empties the list", () => {
  let { box } = popup([login("anna", "a")]);
  box.selectBy(false, false);
  let seen = [];
  box.addEventListener("popuphidden", () => seen.push(box.selectedIndex));
  box.hidePopup();
  box.hidePopup();
  assert.deepEqual(seen, [0]);
  assert.equal(box.hidden, true);
  assert.equal(box.selectedIndex, -1);
  assert.equal(box.children.length, 0);
});

test("saved passwords are filled only for the page's own origin", () => {
  let prefs = read("../app/profile/coldfox.js");
  assert.ok(prefs.includes('pref("signon.autofillForms", true);'), "autofillForms");
  for (let name of ["includeOtherSubdomainsInLookup", "schemeUpgrades", "generation.enabled"]) {
    assert.ok(prefs.includes(`pref("signon.${name}", false);`), name);
  }
});

test("a field scrolled out of sight does not put the list over the browser's bars", () => {
  let { box } = popup([login("anna", "a")]);
  for (let y of [-20, 10, 900]) { // screen places: above the page, at its top edge, below it
    box.openPopupAtScreenRect("after_start", 140, y, 280, 30);
    box.invalidate();
    let top = parseFloat(box.style.top);
    assert.ok(top >= 4 && top + parseFloat(box.style.maxHeight) <= 596, y + " -> " + top);
  }
});

test("the browser's own questions are drawn above the list", () => {
  let css = read("../content/main.css");
  let z = id => Number(new RegExp(`^#${id} \\{[^}]*?z-index: (\\d+)`, "m").exec(css)[1]);
  for (let id of ["permbar", "pwbar", "secpanel"]) {
    assert.ok(z("formpopup") < z(id), id);
  }
});

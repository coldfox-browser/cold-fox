/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

const MAX_TEXT = 40000;

// "Show password" turns the field into a text field; the engine remembers what it was, and
// the autocomplete hint covers a field that is already shown when the page loads.
const isPasswordField = el => el.hasBeenTypePassword || /password/i.test(el.getAttribute("autocomplete") || "");

// Also looks inside web components, where many login forms live.
function hasPasswordField(root) {
  if ([...root.querySelectorAll("input")].some(isPasswordField)) {
    return true;
  }
  for (let el of root.querySelectorAll("*")) {
    let shadow = el.openOrClosedShadowRoot;
    if (shadow && hasPasswordField(shadow)) {
      return true;
    }
  }
  return false;
}

// Runs inside the page. Only answers when the AI agent feature is on (the parent
// only asks then) and only describes the page; it never changes it.
export class ColdFoxAgentChild extends JSWindowActorChild {
  receiveMessage({ name, data }) {
    if (name === "sensitive") {
      return !!this.document && hasPasswordField(this.document);
    }
    if (name !== "read") {
      return null;
    }
    let doc = this.document;
    let win = this.contentWindow;
    if (!doc || !win) {
      return null;
    }
    let sensitive = hasPasswordField(doc);
    let out = {
      url: doc.location?.href || "",
      title: doc.title || "",
      sensitive,
    };
    if (sensitive && !data?.allowSensitive) {
      return out;
    }
    let text = (doc.body?.innerText || "").replace(/\n{3,}/g, "\n\n").trim();
    out.truncated = text.length > MAX_TEXT;
    out.text = text.slice(0, MAX_TEXT);
    out.headings = [...doc.querySelectorAll("h1,h2,h3")].slice(0, 40).map(h => h.textContent.trim().slice(0, 120)).filter(Boolean);
    out.links = [...doc.querySelectorAll("a[href]")].slice(0, 60).map(a => ({
      text: (a.textContent || "").trim().slice(0, 80),
      href: a.href,
    })).filter(l => l.text && /^https?:/.test(l.href));
    out.selection = (win.getSelection()?.toString() || "").trim().slice(0, 2000);
    return out;
  }
}

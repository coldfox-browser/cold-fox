/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Small developer panel (F12): a JavaScript console and an element outline for the current tab.
// Gecko's full DevTools client is not part of this build, so this is a light replacement.

const ColdFoxDevTools = {
  tab: "console",
  history: [],

  actor() {
    return selected?.browser?.browsingContext?.currentWindowGlobal?.getActor("ColdFoxContext");
  },

  toggle() {
    let p = $("devpanel");
    if (p.hidden) {
      this.open();
    } else {
      p.hidden = true;
    }
  },

  open(tab = this.tab) {
    let p = $("devpanel");
    this.tab = tab;
    p.hidden = false;
    this.build();
    if (tab === "elements") {
      this.refresh();
    } else {
      $("dev-input").focus();
    }
  },

  build() {
    let p = $("devpanel");
    if (!p.firstChild) {
      let head = el("div", { class: "devhead" });
      for (let [id, label] of [["console", "Console"], ["elements", "Elements"]]) {
        let b = el("button", { type: "button", class: "devtab", id: "dev-tab-" + id, text: label });
        b.addEventListener("click", () => this.open(id));
        head.append(b);
      }
      let close = el("button", { type: "button", class: "devclose", title: "Close (F12)", text: "\u00d7" });
      close.addEventListener("click", () => { p.hidden = true; });
      head.append(el("span", { class: "dlspace" }), close);
      let input = el("input", { type: "text", id: "dev-input", spellcheck: "false", placeholder: "Run JavaScript in this page" });
      input.addEventListener("keydown", e => {
        if (e.key === "Enter" && input.value.trim()) {
          let code = input.value;
          this.history.push(code);
          input.value = "";
          this.run(code);
        } else if (e.key === "Escape") {
          p.hidden = true;
        }
      });
      p.append(head, el("div", { id: "dev-out" }), input);
    }
    for (let id of ["console", "elements"]) {
      $("dev-tab-" + id).toggleAttribute("selected", id === this.tab);
    }
    $("dev-input").hidden = this.tab !== "console";
  },

  line(text, cls) {
    let out = $("dev-out");
    out.append(el("div", { class: "devline " + cls, text }));
    out.scrollTop = out.scrollHeight;
  },

  async run(code) {
    this.line("> " + code, "in");
    let a = this.actor();
    if (!a) {
      this.line("No page to run code in", "err");
      return;
    }
    try {
      let r = await a.sendQuery("eval", code);
      for (let l of r.logs) {
        this.line(l.text, l.level);
      }
      this.line(r.text, r.ok ? "out" : "err");
    } catch (e) {
      this.line(String(e), "err");
    }
  },

  async refresh() {
    let out = $("dev-out");
    let a = this.actor();
    try {
      let tree = a ? await a.sendQuery("dom") : "";
      out.replaceChildren(el("pre", { class: "devtree", text: tree || "No page" }));
    } catch (e) {
      out.replaceChildren(el("pre", { class: "devtree", text: String(e) }));
    }
  },
};

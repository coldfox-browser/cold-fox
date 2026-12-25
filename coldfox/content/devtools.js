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
      globalThis.ColdFoxA11y?.closing(p);
      p.hidden = true;
    }
  },

  open(tab = this.tab) {
    let p = $("devpanel");
    this.tab = tab;
    let was = document.activeElement;
    if (!p.contains(was)) {
      globalThis.ColdFoxA11y?.from.set(p, was);
    }
    p.hidden = false;
    this.build();
    if (tab === "elements") {
      this.refresh();
    } else {
      $("dev-input").focus();
    }
  },

  // "Inspect element" in the page menu: the outline of the clicked frame, that element marked.
  inspect(actor) {
    this.tab = "elements";
    $("devpanel").hidden = false;
    this.build();
    return this.refresh(actor, true);
  },

  build() {
    leaveFullScreen();
    let p = $("devpanel");
    if (!p.firstChild) {
      let head = el("div", { class: "devhead" });
      for (let [id, label] of [["console", "Console"], ["elements", "Elements"]]) {
        let b = el("button", { type: "button", class: "devtab", id: "dev-tab-" + id, text: label });
        b.addEventListener("click", () => this.open(id));
        head.append(b);
      }
      let close = el("button", { type: "button", class: "devclose", title: "Close (F12)", text: "\u00d7" });
      close.setAttribute("aria-label", "Close developer tools (F12)");
      close.addEventListener("click", () => this.toggle());
      head.append(el("span", { class: "dlspace" }), close);
      let input = el("input", { type: "text", id: "dev-input", spellcheck: "false", placeholder: "Run JavaScript in this page", "aria-label": "Run JavaScript in this page" });
      input.addEventListener("keydown", e => {
        if (e.key === "Enter" && input.value.trim()) {
          let code = input.value;
          this.history.push(code);
          input.value = "";
          this.run(code);
        } else if (e.key === "Escape") {
          this.toggle();
        }
      });
      p.append(head, el("div", { id: "dev-out", role: "log", "aria-label": "Output" }), input);
    }
    for (let id of ["console", "elements"]) {
      $("dev-tab-" + id).toggleAttribute("selected", id === this.tab);
      $("dev-tab-" + id).setAttribute("aria-pressed", String(id === this.tab));
    }
    $("dev-input").hidden = this.tab !== "console";
    globalThis.ColdFoxDevStyles?.sync(this.tab);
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

  async refresh(a = this.actor(), inspect = false) {
    let out = $("dev-out");
    try {
      let dom = a ? await a.sendQuery("dom", inspect) : "";
      let text = (inspect ? dom.text : dom) || tr("No page");
      let tree = el("pre", { class: "devtree", text });
      let mark = null;
      if (inspect && dom.mark >= 0) {
        let lines = text.split("\n");
        mark = el("span", { class: "devmark", text: lines[dom.mark] });
        tree.replaceChildren(lines.slice(0, dom.mark).map(l => l + "\n").join(""), mark, "\n" + lines.slice(dom.mark + 1).join("\n"));
      }
      out.replaceChildren(tree);
      mark?.scrollIntoView({ block: "center" });
      globalThis.ColdFoxDevStyles?.show(dom && a, tree, mark ? dom.mark : -1);
    } catch (e) {
      out.replaceChildren(el("pre", { class: "devtree", text: String(e) }));
      globalThis.ColdFoxDevStyles?.show(null);
    }
  },
};

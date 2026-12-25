/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// The developer panel's styles pane: pick an element in the outline and see its rules,
// computed values and box, with the element highlighted on the page. Read only. The page
// is read in its own process (DevStyles.sys.mjs); everything it sends back is shown as
// text, never as markup, style or a link. Nothing here runs while the panel is closed.

// var, not const: devtools.js calls it as globalThis.ColdFoxDevStyles?.
var ColdFoxDevStyles = {
  actor: null, // the frame the outline came from
  rows: [],
  picked: -1,
  data: null,
  view: "rules",
  all: false, // every computed value, not only the ones something sets
  request: 0,
  pane: null,
  watch: null,

  // The outline was drawn: make its lines pickable. mark is the line "Inspect element" chose.
  show(actor, tree, mark = -1) {
    let panel = $("devpanel");
    if (!actor || !tree || panel.hidden || ColdFoxDevTools.tab !== "elements") {
      this.close();
      return;
    }
    if (this.actor && this.actor !== actor) {
      this.send("clear");
    } else {
      this.send("unmark");
    }
    this.actor = actor;
    this.picked = -1;
    this.data = null;
    this.request++;

    let lines = tree.textContent.split("\n");
    this.rows = lines.map((text, i) => el("span", { class: "devrow", id: "dev-row-" + i, role: "option", "aria-selected": "false", text }));
    tree.replaceChildren(...this.rows.flatMap((row, i) => (i ? ["\n", row] : [row])));
    tree.setAttribute("role", "listbox");
    tree.setAttribute("aria-label", tr("Page elements")); // the tree holds page text: l10n leaves it alone
    tree.tabIndex = 0;
    let lineOf = target => this.rows.indexOf(target.closest?.(".devrow"));
    tree.addEventListener("click", e => {
      // dragging over the text selects it, to copy
      if (lineOf(e.target) >= 0 && window.getSelection().isCollapsed) {
        this.pick(lineOf(e.target));
      }
    });
    tree.addEventListener("mouseover", e => lineOf(e.target) >= 0 && this.send("highlight", lineOf(e.target)));
    tree.addEventListener("mouseleave", () => this.send(this.picked >= 0 ? "highlight" : "unmark", this.picked));
    tree.addEventListener("keydown", e => {
      let step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
      if (step && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        this.pick(Math.max(0, Math.min(this.rows.length - 1, this.picked + step)));
      }
    });

    this.build();
    this.watch ??= new MutationObserver(() => panel.hidden && this.close());
    this.watch.observe(panel, { attributeFilter: ["hidden"] });
    this.paint();
    if (mark >= 0 && this.rows[mark]) {
      this.pick(mark);
    }
  },

  // The panel was closed or another of its tabs chosen: no pane, no highlight, no listeners.
  close() {
    this.watch?.disconnect();
    this.watch = null;
    this.send("clear");
    this.actor = null;
    this.rows = [];
    this.picked = -1;
    this.data = null;
    this.request++;
    this.pane?.remove();
    this.pane = null;
    $("devpanel").removeAttribute("data-styles");
  },

  sync(tab) {
    if (tab !== "elements") {
      this.close();
    }
  },

  send(op, line) {
    try {
      this.actor?.sendAsyncMessage("styles", { op, line });
    } catch (e) {
      // the page is gone
    }
  },

  async pick(line) {
    let row = this.rows[line];
    if (!row) {
      return; // an outline left on screen after the pane was closed
    }
    this.rows[this.picked]?.setAttribute("aria-selected", "false");
    this.picked = line;
    row.setAttribute("aria-selected", "true");
    row.parentNode.setAttribute("aria-activedescendant", row.id);
    row.scrollIntoView({ block: "nearest" });
    let request = ++this.request;
    let data;
    try {
      data = await this.actor.sendQuery("styles", { op: "pick", line });
    } catch (e) {
      console.error(e);
      data = { lost: true };
    }
    if (request === this.request) {
      this.data = data;
      this.paint();
    }
  },

  build() {
    let panel = $("devpanel");
    panel.setAttribute("data-styles", "");
    if (this.pane) {
      return;
    }
    let head = el("div", { class: "devstyles-head" });
    for (let [view, label] of [["rules", "Rules"], ["computed", "Computed"], ["box", "Box model"]]) {
      let button = el("button", { type: "button", class: "devtab", "data-view": view, text: label });
      button.addEventListener("click", () => {
        this.view = view;
        this.paint();
      });
      head.append(button);
    }
    this.pane = el("div", { class: "devstyles", role: "region", "aria-label": "Element styles" }, head, el("div", { class: "devstyles-body" }));
    $("dev-out").after(this.pane);
  },

  paint() {
    if (!this.pane) {
      return;
    }
    for (let button of this.pane.querySelectorAll(".devstyles-head button")) {
      button.toggleAttribute("selected", button.dataset.view === this.view);
      button.setAttribute("aria-pressed", String(button.dataset.view === this.view));
    }
    let body = this.pane.querySelector(".devstyles-body");
    let data = this.data;
    let note = !data ? tr("Pick an element to see its styles")
      : data.gone ? tr("That element is no longer on the page")
      : data.lost ? tr("The page changed. Open Elements again to reload the list.")
      : "";
    if (note) {
      body.replaceChildren(el("p", { class: "devnote", text: note }));
      return;
    }
    body.replaceChildren(el("div", { class: "devpicked", "data-raw": "", text: data.label }), ...this[this.view](data));
  },

  // ---------- rules ----------
  source(rule) {
    let fixed = {
      attribute: tr("element style"),
      ua: tr("browser style"),
      user: tr("user style"),
      hint: tr("HTML attribute"),
      animations: tr("animation"),
      transitions: tr("transition"),
    }[rule.origin];
    let source = rule.source;
    let text = fixed || (source?.kind === "constructed" ? tr("constructed style sheet") : "");
    if (!text && source?.kind === "inline") {
      text = "<style>:" + Number(source.line);
    } else if (!text && source?.kind === "file") {
      let name = source.href.startsWith("data:") ? "data:" : source.href.split(/[?#]/)[0].split("/").filter(Boolean).pop();
      text = name + ":" + Number(source.line);
    }
    let node = el("span", { class: "devsrc", "data-raw": "", text });
    if (source?.href) {
      node.setAttribute("title", source.href);
    }
    return node;
  },

  declaration(decl) {
    let line = el("div", { class: "devdecl" + (decl.over ? " over" : "") },
      el("span", { class: "devprop", "data-raw": "", text: decl.name }), ": ",
      el("span", { class: "devvalue", "data-raw": "", text: decl.value + (decl.important ? " !important" : "") }), ";");
    if (decl.over) {
      line.setAttribute("title", tr("overridden"));
      line.append(el("span", { class: "sr-only", text: tr("overridden") }));
    } else if (decl.partly.length) {
      line.append(el("div", { class: "devpartly", "data-raw": "", text: tr("Partly overridden: {names}", { names: decl.partly.join(", ") }) }));
    }
    return line;
  },

  rules(data) {
    let out = [];
    let depth = 0;
    for (let rule of data.rules) {
      if (rule.depth !== depth) {
        depth = rule.depth;
        out.push(el("div", { class: "devfrom", "data-raw": "", text: tr("Inherited from {element}", { element: rule.from }) }));
      }
      let head = el("div", { class: "devrule-head" }, el("span", { class: "devsel", "data-raw": "", text: rule.selector }), this.source(rule));
      out.push(el("div", { class: "devrule" + (rule.origin === "ua" ? " ua" : "") },
        ...rule.context.map(text => el("div", { class: "devat", "data-raw": "", text })),
        head, ...rule.decls.map(decl => this.declaration(decl))));
    }
    if (!data.rules.length) {
      out.push(el("p", { class: "devnote", text: tr("No style rules match this element") }));
    }
    if (data.cut) {
      out.push(el("p", { class: "devnote", text: tr("Some rules are not shown") }));
    }
    return out;
  },

  // ---------- computed values ----------
  computed(data) {
    let box = el("input", { type: "checkbox" });
    box.checked = this.all;
    box.addEventListener("change", () => {
      this.all = box.checked;
      this.paint();
      this.pane.querySelector("input").focus();
    });
    let list = data.computed.filter(([, , set]) => this.all || set).map(([name, value]) => el("div", { class: "devdecl" },
      el("span", { class: "devprop", "data-raw": "", text: name }), ": ",
      el("span", { class: "devvalue", "data-raw": "", text: value }), ";"));
    return [el("label", { class: "devall" }, box, el("span", { text: tr("Show all values") })), ...list];
  },

  // ---------- box model ----------
  box(data) {
    let box = data.box;
    if (!box) {
      return [el("p", { class: "devnote", text: tr("This element draws no box") })];
    }
    let number = (value, side) => el("span", { class: "devbm-" + side, "data-raw": "", text: String(Number(value)) });
    let inner = el("div", { class: "devbm-content", "data-raw": "", text: Number(box.content[0]) + " \u00d7 " + Number(box.content[1]) });
    // the names are CSS's own, the same in every language
    for (let name of ["padding", "border", "margin"]) {
      let [top, right, bottom, left] = box[name];
      inner = el("div", { class: "devbm devbm-" + name },
        el("span", { class: "devbm-name", "data-raw": "", text: name }),
        number(top, "top"), number(left, "left"), el("div", { class: "devbm-in" }, inner), number(right, "right"), number(bottom, "bottom"));
    }
    let facts = [["position", box.position], ["box-sizing", box.sizing]].map(([name, value]) => el("div", { class: "devbm-facts", "data-raw": "", text: name + ": " + value }));
    return [inner, ...facts];
  },
};

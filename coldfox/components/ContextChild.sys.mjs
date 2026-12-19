/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

const COMMANDS = { cmd_copy: "copy", cmd_cut: "cut", cmd_paste: "paste", cmd_selectAll: "selectAll" };

// Runs inside the page: describes what was right-clicked.
export class ColdFoxContextChild extends JSWindowActorChild {
  handleEvent(event) {
    // Middle click, or Ctrl / Shift + click, on a link opens it in a new tab.
    if ((event.type === "auxclick" && event.button === 1) || (event.type === "click" && event.button === 0 && (event.ctrlKey || event.shiftKey || event.metaKey))) {
      if (event.defaultPrevented || (!event.isTrusted && !Services.env.exists("COLDFOX_AUTOTEST"))) {
        return;
      }
      let a = event.composedTarget?.closest?.("a[href]");
      if (a && /^https?:/i.test(a.href)) {
        event.preventDefault();
        this.sendAsyncMessage("openlink", { url: a.href, foreground: event.type === "click" && event.shiftKey && !event.ctrlKey });
      }
      return;
    }
    if (event.type !== "contextmenu" || event.defaultPrevented) {
      return;
    }
    let t = event.composedTarget;
    let win = this.contentWindow;
    if (!t || !win) {
      return;
    }
    let link = t.closest?.("a[href]");
    let img = t.closest?.("img[src]");
    let tag = t.localName;
    let editable = !!(t.isContentEditable || tag === "textarea" || (tag === "input" && !/^(button|checkbox|radio|submit|reset|image|range|color|file)$/.test(t.type)));
    this.sendAsyncMessage("menu", {
      screenX: event.screenX,
      screenY: event.screenY,
      linkURL: link?.href || "",
      linkText: (link?.textContent || "").trim().slice(0, 120),
      imageURL: img?.currentSrc || img?.src || "",
      editable,
      selection: (win.getSelection()?.toString() || "").trim().slice(0, 500),
    });
  }

  receiveMessage({ name, data }) {
    if (name === "cmd" && COMMANDS[data]) {
      this.document.execCommand(COMMANDS[data]);
    }
  }
}

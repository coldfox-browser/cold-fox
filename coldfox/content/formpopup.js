/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// The list under a form field: a page's <datalist> suggestions, saved logins and what
// you typed there before. The engine finds the entries and fills the field; this draws
// the list and offers the names the engine's own popup would (see AutoCompleteParent).
// Nothing is filled until the person picks a row with a click, or the keys and Enter.

const ColdFoxFormPopup = {
  init() {
    let box = document.getElementById("formpopup");
    let view = null; // the entries, as the engine hands them over
    let index = -1;
    let open = false;
    let anchor = null; // the field, in window coordinates
    let area = null; // the page, in window coordinates: the list stays on it

    const rows = () => [...box.children];
    const select = i => {
      index = rows()[i] && !rows()[i].hasAttribute("note") ? i : -1;
      rows().forEach((r, n) => {
        r.toggleAttribute("selected", n === index);
        r.setAttribute?.("aria-selected", String(n === index));
      });
      rows()[index]?.scrollIntoView({ block: "nearest" });
    };

    const row = i => {
      let style = view.getStyleAt(i);
      let label = view.getLabelAt(i);
      let note = style === "insecureWarning";
      let detail = ""; // the site of a saved login
      if (style === "loginWithOrigin") {
        // Never the value: for a password field it is the password itself. The entry's
        // comment names the site the login belongs to.
        try {
          detail = new URL(JSON.parse(view.getCommentAt(i)).fillMessageData.origin).host;
        } catch (e) {
          // no readable address: the name alone
        }
      }
      let node = el("div", { class: "row", role: "option" },
        el("span", { class: "t", text: label }),
        el("span", { class: "u", text: detail }));
      node.toggleAttribute("note", note);
      node.toggleAttribute("divider", style === "datalist-first");
      // Only a real movement selects: a list that opens under a resting pointer must
      // not put a row in the way of the Enter key.
      node.addEventListener("mousemove", () => {
        if (index !== i) {
          select(i);
        }
      });
      node.addEventListener("click", e => {
        if (e.button === 0 && !note) {
          select(i);
          view.handleEnter(true);
        }
      });
      return node;
    };

    // Below the field, or above it when there is more room there; always over the page,
    // never over the toolbar or the tabs.
    const place = () => {
      box.style.minWidth = Math.min(Math.max(anchor.width, 220), area.width - 8) + "px";
      box.style.maxHeight = "";
      let wanted = box.offsetHeight;
      let below = area.bottom - anchor.bottom - 6;
      let above = anchor.top - area.top - 6;
      let under = below >= wanted || below >= above;
      let height = Math.max(40, Math.min(wanted, under ? below : above));
      box.style.maxHeight = height + "px";
      let left = box.style.direction === "rtl" ? anchor.right - box.offsetWidth : anchor.left;
      box.style.left = Math.max(area.left + 4, Math.min(left, area.right - box.offsetWidth - 4)) + "px";
      // A page can put its field above or below what is shown and still type into it: the
      // list, with the page's own words in it, must not follow it onto the address bar.
      let top = under ? anchor.bottom + 2 : anchor.top - height - 2;
      box.style.top = Math.max(area.top + 4, Math.min(top, area.bottom - height - 4)) + "px";
    };

    const draw = () => {
      box.replaceChildren(...Array.from({ length: view.matchCount }, (x, i) => row(i)));
    };

    // Keeps the keyboard in the page: taking it away would close the list before the click.
    box.addEventListener("mousedown", e => e.preventDefault());

    Object.defineProperties(box, {
      selectedIndex: { get: () => index, set: select },
      view: { get: () => view, set: v => (view = v) },
    });
    Object.assign(box, {
      maxRows: 6,
      // the engine calls this first, with the page's place on the screen
      setConstraintRect(r) {
        area = new DOMRect(r.x - window.mozInnerScreenX, r.y - window.mozInnerScreenY, r.width, r.height);
      },
      openPopupAtScreenRect(position, x, y, width, height) {
        open = true;
        anchor = new DOMRect(x - window.mozInnerScreenX, y - window.mozInnerScreenY, width, height);
        box.dispatchEvent(new CustomEvent("popupshowing"));
      },
      invalidate() {
        if (open) {
          draw();
          index = -1;
          place();
        }
      },
      adjustHeight() {},
      hidePopup() {
        if (!open) {
          return;
        }
        box.hidden = true;
        // the engine reads the selection while it handles this
        box.dispatchEvent(new CustomEvent("popuphidden"));
        open = false;
        index = -1;
        box.replaceChildren();
      },
      closePopup() {
        box.hidePopup();
      },
      // Up and Down walk the rows; one step past either end selects nothing.
      selectBy(reverse, page) {
        let usable = rows().map((r, i) => (r.hasAttribute("note") ? null : i)).filter(i => i !== null);
        if (!usable.length) {
          return;
        }
        let at = usable.indexOf(index);
        let next;
        if (page) {
          next = reverse ? Math.max(0, at - 5) : Math.min(usable.length - 1, at + 5);
        } else {
          let n = usable.length + 1;
          next = ((at + 1 + (reverse ? -1 : 1) + n) % n) - 1;
        }
        select(usable[next] ?? -1);
      },
      // no row has a second button
      navigateSecondaryAction: () => false,
      maybeActivateSecondaryAction: () => false,
      maybeLeaveSecondaryAction: () => false,
    });
  },
};

window.addEventListener("DOMContentLoaded", () => ColdFoxFormPopup.init(), { once: true });

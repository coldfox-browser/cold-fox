/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

// Extensions' right-click entries and keyboard shortcuts in this window. Entries go
// into Cold Fox's own menu, after its own ones and always marked with the extension;
// shortcuts only get the keys Cold Fox leaves free. Private windows have neither.

var ColdFoxExt = {
  lib: ChromeUtils.importESModule("resource:///modules/ExtMenus.sys.mjs"),
  // The menu on screen, when extensions take part in it: { draw, providers }.
  open: null,

  providers(ctx) {
    if (PRIVATE) {
      return [];
    }
    return [...ExtBridge.menus.values()].filter(p => !ctx.extensionId || p.id === ctx.extensionId);
  },

  // What to say about a right-click in a page, or null when no extension is listening.
  pageContext(browser, d) {
    let tab = tabs.find(t => t.browser === browser);
    if (!tab || PRIVATE || !ExtBridge.menus.size) {
      return null;
    }
    let pageUrl = browser.currentURI?.spec || tab.url;
    // taken on our side of the process boundary, like the menu's principal
    let frame = clickedFrame(browser, d);
    let inFrame = !!frame && frame.browsingContext.id !== browser.browsingContext.id;
    return {
      tab,
      viewType: "tab",
      pageUrl,
      inFrame,
      frameUrl: inFrame ? frame.documentURI.spec : pageUrl,
      frameId: inFrame ? frame.browsingContext.id : 0,
      onLink: !!d.linkURL,
      linkUrl: d.linkURL,
      linkText: d.linkText,
      onImage: !d.media && !!d.imageURL,
      onVideo: d.media?.kind === "video",
      onAudio: d.media?.kind === "audio",
      srcUrl: d.media ? d.media.url : d.imageURL,
      onEditable: !!d.editable,
      onPassword: !!d.password,
      isTextSelected: !!d.selection,
      selectionText: d.selection,
    };
  },

  // The entries of all extensions for showMenu. One entry of an extension stands by
  // itself; more go into a submenu under its name (up to six do not on its own button).
  items(ctx, shownIds = {}) {
    let out = [];
    for (let p of this.providers(ctx)) {
      let tree = [];
      try {
        tree = p.view(ctx);
      } catch (e) {
        console.error(e);
      }
      let ids = (shownIds[p.id] = []);
      let collect = list => {
        for (let n of list) {
          if (!n.sep) {
            ids.push(n.id);
            collect(n.children);
          }
        }
      };
      collect(tree);
      if (!tree.length) {
        continue;
      }
      let direct = tree.length === 1 || (ctx.onAction && tree.length <= 6);
      if (direct) {
        out.push(...tree.map(node => this.entry(p, node, ctx, true)));
      } else {
        out.push({ label: p.name, raw: true, title: p.name, ...this.mark(p, p.icon), sub: tree.map(node => this.entry(p, node, ctx, false)) });
      }
    }
    return out;
  },

  mark(p, icon) {
    return icon ? { icon } : { letter: p.name[0].toUpperCase() };
  },

  // marked: it stands among Cold Fox's own entries, so it says whose it is.
  entry(p, node, ctx, marked) {
    if (node.sep) {
      return { sep: true };
    }
    return {
      label: node.label,
      title: p.name,
      ...(node.icon ? { icon: node.icon } : marked ? this.mark(p, p.icon) : {}),
      role: node.type === "checkbox" ? "menuitemcheckbox" : node.type === "radio" ? "menuitemradio" : "",
      checked: node.checked,
      disabled: node.disabled,
      sub: node.children.length ? node.children.map(n => this.entry(p, n, ctx, false)) : null,
      extension: true,
      action: event => this.choose(p, node.id, ctx, event),
    };
  },

  choose(p, id, ctx, event) {
    if (ctx.tab && !tabs.includes(ctx.tab)) {
      return; // closed while the menu was open
    }
    window.coldfoxTakeOver?.(); // extensions act on this window's tabs
    let modifiers = [event?.shiftKey && "Shift", event?.ctrlKey && "Ctrl"].filter(Boolean);
    try {
      if (p.click(id, ctx, modifiers) === "action") {
        this.triggerAction(p.id);
      }
    } catch (e) {
      console.error(e);
    }
  },

  // The extension's toolbar button, pressed for the user (a shortcut or a menu entry).
  triggerAction(id) {
    let api = ExtBridge.actions.get(id);
    let button = [...document.querySelectorAll(".extact")].find(b => b.getAttribute("data-ext") === id);
    if (api && button) {
      leaveFullScreen(); // the popup hangs under the button
      clickExtAction(api, button);
    }
  },

  // Shows a menu that extensions add to. build(entries) returns the whole list.
  show(ctx, build, x, y) {
    window.coldfoxTakeOver?.();
    let ids = {};
    let draw = again => {
      let entries = this.items(ctx, ids);
      showMenu(build(entries), x, y, again);
    };
    draw(false);
    let providers = this.providers(ctx);
    this.open = { draw, providers };
    for (let p of providers) {
      p.shown(ctx, ids[p.id] || []);
    }
  },

  // An extension asked for its changes to show (menus.refresh). Not while the user
  // is inside a submenu.
  refresh() {
    let menu = $("ctxmenu");
    if (this.open && !menu.hidden && !menu.querySelector(".item.back")) {
      let entries = () => [...menu.querySelectorAll(".item")];
      let at = entries().indexOf(document.activeElement);
      this.open.draw(true);
      entries()[at]?.focus(); // the keyboard stays where it was
    }
  },

  closed() {
    let open = this.open;
    this.open = null;
    open?.providers.forEach(p => p.hidden());
  },

  // A key press Cold Fox itself has no use for. True when an extension took it.
  key(e) {
    if (PRIVATE || e.repeat || !ExtBridge.commands.size || !selected) {
      return false;
    }
    let shortcut = this.lib.shortcutFromEvent(e);
    if (!shortcut) {
      return false; // plain typing
    }
    let commands = new Map([...ExtBridge.commands].map(([id, c]) => {
      let usable = [...c.commands].filter(([name]) => name !== "_execute_page_action" &&
        (name !== "_execute_sidebar_action" || ExtBridge.sidebars.has(id)));
      return [id, new Map(usable)];
    }));
    let hit = this.lib.findCommand(commands, shortcut);
    if (!hit) {
      return false;
    }
    window.coldfoxTakeOver?.();
    let extension = ExtBridge.commands.get(hit.extensionId);
    if (hit.name === (extension.manifestVersion < 3 ? "_execute_browser_action" : "_execute_action")) {
      this.triggerAction(hit.extensionId);
    } else if (hit.name === "_execute_sidebar_action") {
      leaveFullScreen(); // the sidebar is not shown there
      ColdFoxExtSidebar.toggle(hit.extensionId);
    } else {
      extension.run(hit.name);
    }
    return true;
  },

  // Right-click on an extension's toolbar button.
  buttonMenu(id, x, y) {
    if (!selected) {
      return;
    }
    let ctx = { tab: selected, onAction: true, extensionId: id, pageUrl: selected.browser?.currentURI?.spec || selected.url };
    let manage = { label: "Manage extensions", action: () => ExtBridge.host?.openExtensionSettings?.() };
    this.show(ctx, entries => (entries.length ? [...entries, { sep: true }, manage] : [manage]), x, y);
  },
};

window.addEventListener("DOMContentLoaded", () => {
  document.getElementById("ext-actions").addEventListener("contextmenu", e => {
    let button = e.target.closest(".extact");
    if (button) {
      e.preventDefault();
      closeExtPopup();
      ColdFoxExt.buttonMenu(button.getAttribute("data-ext"), e.clientX, e.clientY);
    }
  });
}, { once: true });

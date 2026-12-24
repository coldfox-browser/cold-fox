/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// The logic behind extensions' right-click entries (menus / contextMenus) and keyboard
// shortcuts (commands). No Gecko objects here: ext-coldfox-menus.js feeds it what
// extensions create, extmenus.js draws it. Titles and icons are the extension's own
// words, so nothing of them is shown unchecked.

const MAX_LABEL = 64;
const MAX_ITEMS = 1000; // per extension

// One line of plain text: no control characters and nothing that turns the writing
// direction around (it could make an entry read as something else).
export function cleanText(text, max = MAX_LABEL) {
  let line = String(text ?? "")
    .replace(/[\u200E\u200F\u202A-\u202E\u2066-\u2069\u061C\uFEFF]/g, "")
    .replace(/[\s\p{Cc}]+/gu, " ")
    .trim();
  let chars = Array.from(line);
  return chars.length > max ? chars.slice(0, max - 1).join("") + "\u2026" : line;
}

// "&x" marks an access key ("&&" is a real &) and "%s" stands for the selected text.
export function menuLabel(title, selection) {
  let label = String(title ?? "").replace(/&([\s\S]|$)/g, "$1");
  if (selection) {
    label = label.replace(/%s/g, () => cleanText(selection, 32));
  }
  return cleanText(label);
}

// An icon may only be a file of the extension itself, or a picture written into the
// address: never the web (it would tell a server when a menu is opened) and never
// anything on this PC or in the browser.
export function iconUrl(icons, base, wanted = 32) {
  if (!icons || !base) {
    return "";
  }
  let sizes = Object.keys(icons).map(Number).filter(n => n > 0).sort((a, b) => a - b);
  let size = sizes.find(n => n >= wanted) ?? sizes.at(-1);
  let path = size && icons[size];
  if (typeof path !== "string" || !path) {
    return "";
  }
  if (/^data:image\//i.test(path)) {
    return path;
  }
  try {
    let url = new URL(path, base);
    let own = new URL(base);
    return url.protocol === own.protocol && url.host === own.host ? url.href : "";
  } catch (e) {
    return "";
  }
}

const CONTEXT_FLAGS = {
  onAudio: ["audio"],
  onEditable: ["editable"],
  inFrame: ["frame"],
  onImage: ["image"],
  onLink: ["link"],
  onPassword: ["password"],
  isTextSelected: ["selection"],
  onVideo: ["video"],
  onAction: ["action", "browser_action"],
  onTab: ["tab"],
};

// The contexts a click is in, as extensions name them.
export function menuContexts(ctx) {
  let found = new Set();
  for (let [flag, names] of Object.entries(CONTEXT_FLAGS)) {
    if (ctx[flag]) {
      names.forEach(n => found.add(n));
    }
  }
  if (!found.size) {
    found.add("page");
  }
  if (!ctx.onTab) {
    found.add("all"); // the tab strip is not part of "all"
  }
  return found;
}

function matches(pattern, url) {
  try {
    return !!url && pattern.matches(url);
  } catch (e) {
    return false;
  }
}

// The entries one extension has created.
export class MenuSet {
  // compile(patterns, forTargets) -> { matches(url) }; throws on a bad pattern.
  constructor(compile) {
    this.compile = compile;
    this.items = new Map(); // id -> item
    this.roots = [];
    this.lastId = 0;
  }

  create(props) {
    let id = props.id ?? ++this.lastId;
    if (this.items.has(id)) {
      throw new Error("ID already exists: " + id);
    }
    if (this.items.size >= MAX_ITEMS) {
      throw new Error("Too many menu items.");
    }
    let parent = null;
    if (props.parentId != null) {
      parent = this.items.get(props.parentId);
      if (!parent) {
        throw new Error("Cannot find menu item with id " + props.parentId);
      }
    }
    let item = { type: "normal", checked: false, enabled: true, visible: true, title: "", contexts: parent?.contexts ?? ["all"], children: [] };
    this.apply(item, props);
    item.id = id;
    item.parentId = parent?.id;
    this.items.set(id, item);
    (parent?.children ?? this.roots).push(item);
    if (item.type === "radio" && item.checked) {
      this.uncheckGroup(item);
    }
    return item;
  }

  // null and undefined mean "not given", except for icons, where null removes them.
  apply(item, props) {
    // compiled first: a bad pattern leaves the item as it was
    let doc = props.documentUrlPatterns != null ? this.compile(props.documentUrlPatterns, false) : null;
    let target = props.targetUrlPatterns != null ? this.compile(props.targetUrlPatterns, true) : null;
    for (let [name, value] of Object.entries(props)) {
      if (value != null && name !== "id" && name !== "parentId") {
        item[name] = value;
      }
    }
    if ("icons" in props && props.icons === null) {
      item.icons = null;
    }
    if (doc) {
      item.documentPattern = doc;
    }
    if (target) {
      item.targetPattern = target;
    }
  }

  get(id) {
    let item = this.items.get(id);
    if (!item) {
      throw new Error("Cannot find menu item with id " + id);
    }
    return item;
  }

  siblings(item) {
    return item.parentId === undefined ? this.roots : this.items.get(item.parentId).children;
  }

  update(id, props) {
    let item = this.get(id);
    let parent = null;
    if (props.parentId != null && props.parentId !== item.parentId) {
      parent = this.get(props.parentId);
      for (let up = parent; up; up = this.items.get(up.parentId)) {
        if (up === item) {
          throw new Error("MenuItem cannot be an ancestor (or self) of its new parent.");
        }
      }
    }
    this.apply(item, props);
    if (parent) {
      let list = this.siblings(item);
      list.splice(list.indexOf(item), 1);
      item.parentId = parent.id;
      parent.children.push(item);
    }
    if (item.type === "radio" && props.checked) {
      this.uncheckGroup(item);
    }
    return item;
  }

  // Removes an item with everything under it. Returns their ids.
  remove(id) {
    let item = this.get(id);
    let list = this.siblings(item);
    list.splice(list.indexOf(item), 1);
    let ids = [];
    let drop = it => {
      ids.push(it.id);
      this.items.delete(it.id);
      it.children.forEach(drop);
    };
    drop(item);
    return ids;
  }

  clear() {
    this.items.clear();
    this.roots = [];
  }

  // Radio items next to each other are one group.
  uncheckGroup(item) {
    let list = this.siblings(item);
    let at = list.indexOf(item);
    for (let step of [-1, 1]) {
      for (let i = at + step; list[i]?.type === "radio"; i += step) {
        list[i].checked = false;
      }
    }
  }

  // The user chose an entry: flips its mark and says what it was before.
  click(id) {
    let item = this.get(id);
    let wasChecked = !!item.checked;
    if (item.type === "checkbox") {
      item.checked = !wasChecked;
    } else if (item.type === "radio") {
      item.checked = true;
      this.uncheckGroup(item);
    }
    return { item, wasChecked };
  }

  shows(item, ctx, contexts) {
    if (!item.visible || !item.contexts.some(c => contexts.has(c))) {
      return false;
    }
    if (item.viewTypes && !item.viewTypes.includes(ctx.viewType)) {
      return false;
    }
    if (item.documentPattern && !matches(item.documentPattern, ctx.inFrame ? ctx.frameUrl : ctx.pageUrl)) {
      return false;
    }
    if (item.targetPattern) {
      let urls = [];
      if (ctx.onImage || ctx.onAudio || ctx.onVideo) {
        urls.push(ctx.srcUrl);
      }
      if (ctx.onLink) {
        urls.push(ctx.linkUrl);
      }
      return urls.some(u => matches(item.targetPattern, u));
    }
    return true;
  }

  // What a menu opened in ctx lists: the entries that fit, separators only between others.
  view(ctx, base = "") {
    let contexts = menuContexts(ctx);
    let walk = list => {
      let out = [];
      for (let item of list) {
        if (!this.shows(item, ctx, contexts)) {
          continue;
        }
        if (item.type === "separator") {
          if (out.length && !out.at(-1).sep) {
            out.push({ sep: true });
          }
          continue;
        }
        let label = menuLabel(item.title, ctx.isTextSelected ? ctx.selectionText : "");
        if (!label) {
          continue;
        }
        out.push({
          id: item.id,
          label,
          type: item.type,
          checked: !!item.checked,
          disabled: !item.enabled,
          icon: iconUrl(item.icons, base),
          children: walk(item.children),
        });
      }
      if (out.at(-1)?.sep) {
        out.pop();
      }
      return out;
    };
    return walk(this.roots);
  }
}

// ---------- keyboard shortcuts ----------
const NAMED_KEYS = {
  ",": "Comma",
  ".": "Period",
  " ": "Space",
  Home: "Home",
  End: "End",
  PageUp: "PageUp",
  PageDown: "PageDown",
  Insert: "Insert",
  Delete: "Delete",
  ArrowUp: "Up",
  ArrowDown: "Down",
  ArrowLeft: "Left",
  ArrowRight: "Right",
  MediaTrackNext: "MediaNextTrack",
  MediaTrackPrevious: "MediaPrevTrack",
  MediaPlayPause: "MediaPlayPause",
  MediaStop: "MediaStop",
};

// Never given to an extension: what edits text, and what belongs to Windows.
const RESERVED = new Set(["Ctrl+C", "Ctrl+X", "Ctrl+V", "Ctrl+A", "Ctrl+Z", "Ctrl+Y", "Ctrl+Shift+V", "Ctrl+Shift+Z", "Alt+F4", "Alt+Space"]);

// "Shift+Ctrl+y" -> "Ctrl+Shift+Y": one spelling, so two can be compared.
export function normalizeShortcut(shortcut) {
  let parts = String(shortcut || "").replace(/\s+/g, "").split("+");
  let key = parts.pop();
  if (!key) {
    return "";
  }
  let has = m => parts.includes(m);
  let mods = [(has("Ctrl") || has("Command") || has("MacCtrl")) && "Ctrl", has("Alt") && "Alt", has("Shift") && "Shift"].filter(Boolean);
  return [...mods, key.length === 1 ? key.toUpperCase() : key].join("+");
}

// The shortcut a key press is, written as manifests write it; "" when it is none an
// extension can have.
export function shortcutFromEvent(e) {
  // Ctrl with Alt is how AltGr types letters on some keyboards.
  if (e.metaKey || (e.ctrlKey && e.altKey)) {
    return "";
  }
  let code = e.code || "";
  let key = NAMED_KEYS[e.key] || "";
  if (/^F([1-9]|1[0-2])$/.test(e.key)) {
    key = e.key;
  } else if (/^(Digit|Numpad)\d$/.test(code) && (e.ctrlKey || e.altKey)) {
    key = code.at(-1); // Shift changes what the digit keys type
  } else if (/^[a-z]$/i.test(e.key)) {
    key = e.key.toUpperCase();
  } else if (!key && /^Key[A-Z]$/.test(code)) {
    key = code[3]; // a layout without Latin letters, or Alt typing something else
  }
  let alone = /^(F\d+|Media\w+)$/.test(key);
  if (!key || (!alone && !e.ctrlKey && !e.altKey)) {
    return "";
  }
  let shortcut = [e.ctrlKey && "Ctrl", e.altKey && "Alt", e.shiftKey && "Shift", key].filter(Boolean).join("+");
  return RESERVED.has(shortcut) ? "" : shortcut;
}

// commands: Map(extension id -> Map(command name -> { shortcut })). The extension
// that came first keeps a shortcut two of them ask for.
export function findCommand(commands, shortcut) {
  if (!shortcut) {
    return null;
  }
  for (let [extensionId, list] of commands) {
    for (let [name, command] of list) {
      if (normalizeShortcut(command.shortcut) === shortcut) {
        return { extensionId, name };
      }
    }
  }
  return null;
}

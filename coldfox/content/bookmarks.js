/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

// The bookmarks panel: folders first, then the bookmarks outside any folder.
// Rows are dragged to reorder them, into a folder or out of one.

const BM_SHOWN = 300; // rows per folder, and outside folders
const openFolders = new Set(); // expanded in this window
let bmEdit = null; // the folder whose name is being typed ("" for a new one), or null
let bmDraft = ""; // what is typed so far
let bmDrawing = false;
let bmDragged = false; // the click that ends a drag must not open anything

function renderBookmarks() {
  let box = $("bookmarks-list");
  if (!box) {
    return;
  }
  let groups = new Map(ColdFoxStore.folderNames().map(name => [name, []]));
  let loose = [];
  for (let b of ColdFoxStore.bookmarks) {
    (groups.get(ColdFoxStore.folderOf(b)) || loose).push(b);
  }
  let parts = [...groups].map(([name, list]) => folderGroup(name, list));
  if (bmEdit === "") {
    parts.push(folderNameField(""));
  }
  parts.push(...loose.slice(0, BM_SHOWN).map(b => bookmarkRow(b)));
  if (!parts.length) {
    parts.push(el("p", { class: "empty", text: "No bookmarks yet. Press the star in the toolbar, or import them in Settings." }));
  }
  let restore = globalThis.ColdFoxA11y?.keepFocus(box);
  bmDrawing = true;
  box.replaceChildren(...parts);
  bmDrawing = false;
  restore?.();
  box.querySelector(".bm-name")?.focus();
}

function bookmarkRow(b) {
  // The title is the part that can be tabbed to; its click reaches the row.
  let row = el("div", { class: "row" },
    el("span", { class: "t", role: "link", tabindex: "0", "data-press": "", "data-key": b.url, "aria-description": b.url, text: b.title || b.url }),
    el("span", { class: "u", text: b.url }),
    el("button", { class: "x", type: "button", title: "Remove", "aria-label": tr("Remove bookmark {title}", { title: b.title }), "data-key": "remove:" + b.url, text: "\u00d7" }));
  row.dataset.url = b.url;
  row.dataset.folder = ColdFoxStore.folderOf(b);
  row.addEventListener("click", e => {
    if (e.target.classList.contains("x")) {
      removeBookmarkRow(b.url);
    } else if (!bmDragged) {
      if (selected) {
        wake(selected);
        load(selected, b.url);
      }
      let focused = $("bookmarks").contains(document.activeElement);
      $("bookmarks").hidden = true;
      if (focused) {
        selected?.browser?.focus();
      }
    }
  });
  row.addEventListener("contextmenu", e => {
    e.preventDefault();
    bookmarkMenu(b, e);
  });
  return row;
}

function removeBookmarkRow(url) {
  ColdFoxStore.removeBookmark(url);
  renderBookmarks();
  renderStar();
}

function folderGroup(name, list) {
  let open = openFolders.has(name);
  let row;
  if (bmEdit === name) {
    row = folderNameField(name);
  } else {
    let label = el("span", { class: "t", role: "button", tabindex: "0", "data-press": "", "data-key": "folder:" + name, "aria-expanded": String(open), text: name });
    row = el("div", { class: "row folder" },
      el("span", { class: "k", "aria-hidden": "true", text: open ? "\u25be" : "\u25b8" }),
      el("span", { class: "pico", "aria-hidden": "true", text: "\uE8B7" }),
      label,
      el("span", { class: "u", text: String(list.length) }),
      el("button", { class: "x rename", type: "button", title: "Rename folder", "aria-label": tr("Rename folder {name}", { name }), "data-key": "rename:" + name, text: "\u270e" }),
      el("button", { class: "x delete", type: "button", title: "Delete folder (its bookmarks are kept)", "aria-label": tr("Delete folder {name} (its bookmarks are kept)", { name }), "data-key": "delete:" + name, text: "\u00d7" }));
    row.dataset.folder = name;
    row.addEventListener("click", e => {
      if (e.target.classList.contains("rename")) {
        editFolderName(name);
      } else if (e.target.classList.contains("delete")) {
        removeFolder(name);
      } else if (!bmDragged) {
        if (!openFolders.delete(name)) {
          openFolders.add(name);
        }
        renderBookmarks();
      }
    });
    row.addEventListener("contextmenu", e => {
      e.preventDefault();
      folderMenu(name, e);
    });
  }
  let group = el("div", { class: "bm-group" }, row);
  group.dataset.folder = name;
  if (open) {
    group.append(...list.slice(0, BM_SHOWN).map(b => bookmarkRow(b)));
    if (!list.length) {
      let hint = el("div", { class: "bm-hint", text: "Empty. Drag bookmarks here." });
      hint.dataset.folder = name;
      group.append(hint);
    }
  }
  return group;
}

// name: the folder being renamed, or "" for a new folder.
function editFolderName(name) {
  bmEdit = bmDraft = name;
  renderBookmarks();
  $("bookmarks-list").querySelector(".bm-name")?.select();
}

function folderNameField(name) {
  let input = el("input", { class: "field bm-name", type: "text", maxlength: "100", spellcheck: "false", placeholder: "Folder name", "aria-label": "Folder name" });
  input.value = bmDraft;
  const finish = keep => {
    // Redrawing the list takes the field away; that is not the end of the typing.
    if (bmDrawing || bmEdit !== name) {
      return;
    }
    let typed = input.value.trim();
    bmEdit = null;
    bmDraft = "";
    if (keep && typed) {
      let done = name ? ColdFoxStore.renameFolder(name, typed) : ColdFoxStore.createFolder(typed);
      if (!done) {
        showToast("A folder with that name already exists");
      } else if (!name || openFolders.delete(name)) {
        openFolders.add(typed);
      }
    }
    renderBookmarks();
  };
  input.addEventListener("input", () => (bmDraft = input.value));
  // after Enter or Esc the folder (or the button that made it) gets the focus back
  const settle = () => {
    let typed = input.value.trim();
    let list = $("bookmarks-list");
    let row = [...list.querySelectorAll("[data-key]")].find(n => n.dataset.key === "folder:" + typed)
      || [...list.querySelectorAll("[data-key]")].find(n => n.dataset.key === "folder:" + name);
    (row || $("bm-new-folder")).focus();
  };
  input.addEventListener("keydown", e => {
    if (e.key === "Enter" || e.key === "Escape") {
      e.preventDefault();
      finish(e.key === "Enter");
      settle();
    }
  });
  input.addEventListener("blur", () => {
    // Switching to another program blurs too, but the field stays the active one.
    if (document.activeElement !== input) {
      finish(true);
    }
  });
  return input;
}

function removeFolder(name) {
  let moved = ColdFoxStore.deleteFolder(name);
  openFolders.delete(name);
  renderBookmarks();
  showToast(moved ? "Folder deleted. Its bookmarks were kept." : "Folder deleted");
}

function folderMenu(name, e) {
  let names = ColdFoxStore.folderNames();
  let i = names.indexOf(name);
  let move = before => {
    ColdFoxStore.moveFolder(name, before);
    renderBookmarks();
  };
  showMenu([
    { label: "Rename folder", action: () => editFolderName(name) },
    { label: "Move up", disabled: i <= 0, action: () => move(names[i - 1]) },
    { label: "Move down", disabled: i < 0 || i === names.length - 1, action: () => move(names[i + 2] ?? null) },
    { sep: true },
    { label: "Delete folder", hint: "keeps bookmarks", action: () => removeFolder(name) },
  ], e.clientX, e.clientY);
}

function bookmarkMenu(b, e) {
  let current = ColdFoxStore.folderOf(b);
  let move = folder => {
    ColdFoxStore.moveBookmark(b.url, folder, null);
    renderBookmarks();
  };
  let items = ColdFoxStore.folderNames().filter(name => name !== current).map(name => ({
    label: tr("Move to \u201c{folder}\u201d", { folder: name.length > 28 ? name.slice(0, 28) + "..." : name }),
    action: () => move(name),
  }));
  if (current) {
    items.push({ label: "Remove from folder", action: () => move("") });
  }
  // what dragging does, for the keyboard
  let peers = ColdFoxStore.bookmarks.filter(x => ColdFoxStore.folderOf(x) === current);
  let at = peers.findIndex(x => x.url === b.url);
  let order = before => {
    ColdFoxStore.moveBookmark(b.url, current, before);
    renderBookmarks();
  };
  items.push(
    { label: "Move up", disabled: at <= 0, action: () => order(peers[at - 1].url) },
    { label: "Move down", disabled: at < 0 || at === peers.length - 1, action: () => order(peers[at + 2]?.url ?? null) });
  if (items.length) {
    items.push({ sep: true });
  }
  items.push({ label: "Remove bookmark", action: () => removeBookmarkRow(b.url) });
  showMenu(items, e.clientX, e.clientY);
}

// ---------- drag and drop ----------
// What a drop at this pointer position would do: { node, where, run }, or null.
function bookmarkDrop(drag, x, y) {
  let panel = $("bookmarks");
  let box = panel.getBoundingClientRect();
  if (panel.hidden || x < box.left || x > box.right || y < box.top || y > box.bottom) {
    return null;
  }
  let list = $("bookmarks-list");
  let lower = node => {
    let r = node.getBoundingClientRect();
    return y >= r.top + r.height / 2;
  };
  if (drag.url === undefined) {
    // A folder goes before or after another folder, with everything in it.
    let groups = [...list.querySelectorAll(".bm-group")];
    let node = groups.find(g => y < g.getBoundingClientRect().bottom) || groups.at(-1);
    if (!node || node.dataset.folder === drag.folder) {
      return null;
    }
    let after = lower(node);
    let others = ColdFoxStore.folderNames().filter(name => name !== drag.folder);
    let before = after ? others[others.indexOf(node.dataset.folder) + 1] ?? null : node.dataset.folder;
    return { node, where: after ? "after" : "before", run: () => ColdFoxStore.moveFolder(drag.folder, before) };
  }
  let node = [...list.querySelectorAll(".row, .bm-hint, .bm-out")].find(n => {
    let r = n.getBoundingClientRect();
    return y >= r.top && y < r.bottom;
  });
  if (!node || node.dataset.url === drag.url) {
    return null;
  }
  let folder = node.dataset.folder;
  if (node.dataset.url === undefined) {
    // a folder's name, an empty folder, or the place to take it out of its folder
    return { node, where: "into", run: () => ColdFoxStore.moveBookmark(drag.url, folder, null) };
  }
  let after = lower(node);
  let others = ColdFoxStore.bookmarks.filter(b => ColdFoxStore.folderOf(b) === folder && b.url !== drag.url);
  let i = others.findIndex(b => b.url === node.dataset.url);
  let before = after ? others[i + 1]?.url ?? null : node.dataset.url;
  return { node, where: after ? "after" : "before", run: () => ColdFoxStore.moveBookmark(drag.url, folder, before) };
}

function initBookmarks() {
  $("bm-new-folder").addEventListener("click", () => editFolderName(""));
  // History has no button of its own in the toolbar.
  $("bm-history").addEventListener("click", () => {
    toggleHistory();
    $("hist-search").focus();
  });
  let drag = null;
  let marked = null;
  const mark = target => {
    marked?.removeAttribute("data-drop");
    marked = target?.node || null;
    marked?.setAttribute("data-drop", target.where);
  };
  const stop = () => {
    mark(null);
    drag?.node.classList.remove("dragging");
    $("bookmarks").querySelector(".bm-out")?.remove();
    drag = null;
  };
  $("bookmarks").addEventListener("mousedown", e => {
    let row = e.target.closest(".row");
    bmDragged = false;
    if (e.button !== 0 || !row || e.target.closest("button")) {
      return;
    }
    let { url, folder } = row.dataset;
    drag = { url, folder, node: url === undefined ? row.parentNode : row, x: e.clientX, y: e.clientY, moved: false };
  });
  window.addEventListener("mousemove", e => {
    if (!drag) {
      return;
    }
    // released where we could not see it, or the panel closed or was redrawn
    if (!(e.buttons & 1) || $("bookmarks").hidden || !drag.node.isConnected) {
      stop();
      return;
    }
    if (!drag.moved) {
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 6) {
        return;
      }
      drag.moved = bmDragged = true;
      drag.node.classList.add("dragging");
      if (drag.url !== undefined && drag.folder) {
        let out = el("div", { class: "bm-out", text: "Drop here to remove from folder" });
        out.dataset.folder = "";
        $("bookmarks-list").append(out);
      }
    }
    let panel = $("bookmarks"), box = panel.getBoundingClientRect();
    // a long list scrolls while the pointer is near its edge
    if (e.clientY < box.top + 30) {
      panel.scrollTop -= 14;
    } else if (e.clientY > box.bottom - 30) {
      panel.scrollTop += 14;
    }
    mark(bookmarkDrop(drag, e.clientX, e.clientY));
  });
  window.addEventListener("mouseup", e => {
    if (!drag || e.button !== 0) {
      return;
    }
    let target = drag.moved && drag.node.isConnected ? bookmarkDrop(drag, e.clientX, e.clientY) : null;
    let moved = drag.moved;
    stop();
    if (moved) {
      target?.run();
      // after the click that follows this release
      setTimeout(() => {
        bmDragged = false;
        if (target) {
          renderBookmarks();
        }
      });
    }
  });
}

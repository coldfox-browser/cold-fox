/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

// The tabs of all windows, for "Switch to tab" in the address bar, and tab search
// (Ctrl+Shift+A): open and recently closed tabs in one list.
//
// Private and normal windows never see each other's tabs: a private window lists the
// private ones only, a normal window the normal ones only.

const TS_CLOSED_SHOWN = 8; // recently closed tabs listed before anything is typed

// This window's tabs as the lists show them. The other windows call this too.
function tabEntries() {
  return tabs.map(tab => ({
    tab,
    win: window,
    title: tab.prefs ? tr("Settings") : tab.home ? tr("New tab") : tab.browser?.contentTitle || tab.title || tab.url,
    url: tab.prefs ? SETTINGS_URL : tab.home ? "" : shownUrl(ColdFoxReader.pageUrl(tabAddress(tab)) || ""),
    lastActive: tab.lastActive,
  }));
}

// Brings this window and the tab forward. False when the tab has gone meanwhile.
function showTab(tab) {
  if (!tabs.includes(tab)) {
    return false;
  }
  if (window.windowState === window.STATE_MINIMIZED) {
    window.restore();
  }
  window.focus();
  selectTab(tab);
  tab.browser?.focus();
  return true;
}

// The open windows of the same kind as this one.
function sameKindWindows() {
  return [...Services.wm.getEnumerator(PRIVATE ? "coldfox:private" : "coldfox:main")]
    .filter(w => !w.closed && w.tabEntries && w.browsingContext.usePrivateBrowsing === PRIVATE);
}

// Every open tab, the one used last first.
function openTabs() {
  return sameKindWindows().flatMap(w => w.tabEntries()).sort((a, b) => b.lastActive - a.lastActive);
}

// An empty start page is closed when you leave it for a tab that is already open.
function leaveStartPage(from) {
  if (from && from !== selected && from.home && !from.pinned && tabs.includes(from)) {
    closeTab(from);
  }
}

// From a list to an open tab. False when it has gone meanwhile.
function switchToTab({ win, tab }) {
  let from = selected;
  if (win.closed || !win.showTab(tab)) {
    return false;
  }
  leaveStartPage(from); // no-op when the tab is in another window: nothing was left here
  return true;
}

// Closed tabs that have not been opened again, the last closed first. Shown like the open
// ones: a name part in the address ("https://bank.com@evil.example/") is not listed.
function recentlyClosed() {
  let list = PRIVATE ? sameKindWindows().flatMap(w => w.closedEntries()) : ExtBridge.closedTabs;
  return list.filter(c => !c.taken).sort((a, b) => b.time - a.time).map(closed => {
    let url = shownUrl(ColdFoxReader.pageUrl(closed.url));
    let title = closed.title && closed.title !== closed.url ? closed.title : url;
    return { title, url, closed };
  });
}

// ---------- the tab search panel ----------
let tsRows = []; // { node, run } of each row that can be picked
let tsIndex = 0;

function toggleTabSearch() {
  if ($("tabsearch").hidden) {
    openTabSearch();
  } else {
    closeTabSearch();
  }
}

function openTabSearch() {
  leaveFullScreen();
  closeMenu();
  globalThis.closeCards?.();
  $("bookmarks").hidden = true;
  closeHistory();
  $("suggest").hidden = true;
  $("tabsearch").hidden = false;
  $("ts-input").value = "";
  tsIndex = 0;
  renderTabSearch();
  globalThis.ColdFoxA11y?.opened($("tabsearch"), $("ts-input")); // notes where to go back to
  $("ts-input").focus();
}

// goBack: return the keyboard to where it was. Not when it has already gone elsewhere.
function closeTabSearch(goBack = true) {
  let panel = $("tabsearch");
  if (panel.hidden) {
    return;
  }
  if (goBack) {
    globalThis.ColdFoxA11y?.closing(panel);
  }
  panel.hidden = true;
  $("ts-list").replaceChildren();
  $("ts-input").removeAttribute("aria-activedescendant");
  tsRows = [];
  $("ts-input").blur();
}

function renderTabSearch() {
  let query = $("ts-input").value.trim();
  // The tab you are on goes last, so Enter at once takes you back to the one before.
  let here = e => e.win === window && e.tab === selected;
  let open = ColdFoxStore.matching(query, openTabs().sort((a, b) => here(a) - here(b)));
  let closed = ColdFoxStore.matching(query, recentlyClosed());
  if (!query) {
    closed = closed.slice(0, TS_CLOSED_SHOWN);
  }
  tsRows = [];
  let parts = [];
  const add = (heading, list, row) => {
    if (list.length) {
      parts.push(el("div", { class: "ts-head", role: "presentation", text: heading }), ...list.map(row));
    }
  };
  add("Open tabs", open, e => tabSearchRow(
    e.tab.crashed ? "\u26a0" : e.tab.sleeping ? "\u2744" : "\u29c9", e.title, e.url,
    here(e) ? "Current tab" : e.win === window ? "" : "Other window",
    () => switchToTab(e)));
  add("Recently closed", closed, c => tabSearchRow("\u21ba", c.title, c.url, "", () => {
    let from = selected;
    takeClosed(c.closed);
    newTab(c.closed.url);
    leaveStartPage(from);
    return true;
  }));
  if (!parts.length) {
    parts.push(el("p", { class: "empty", text: "No tabs match." }));
  }
  $("ts-list").replaceChildren(...parts);
  selectTabSearchRow(Math.min(tsIndex, tsRows.length - 1));
}

function tabSearchRow(glyph, title, url, note, run) {
  let name = [title, url, tr(note)].filter(Boolean).join(", ");
  let node = el("div", { class: "row", id: "ts-row-" + tsRows.length, role: "option", "aria-selected": "false", "aria-label": name },
    el("span", { class: "k", "aria-hidden": "true", text: glyph }),
    el("span", { class: "t", text: title }),
    el("span", { class: "u", text: url }),
    el("span", { class: "act", text: note }));
  let row = { node, run };
  node.addEventListener("click", () => pickTabSearchRow(row));
  tsRows.push(row);
  return node;
}

function selectTabSearchRow(i) {
  tsRows[tsIndex]?.node.removeAttribute("selected");
  tsRows[tsIndex]?.node.setAttribute("aria-selected", "false");
  tsIndex = Math.max(0, i);
  let node = tsRows[tsIndex]?.node;
  if (node) {
    node.setAttribute("selected", "");
    node.setAttribute("aria-selected", "true");
    node.scrollIntoView({ block: "nearest" });
    $("ts-input").setAttribute("aria-activedescendant", node.id);
  } else {
    $("ts-input").removeAttribute("aria-activedescendant");
  }
}

function pickTabSearchRow(row) {
  if (!row) {
    return;
  }
  closeTabSearch(false);
  if (row.run()) {
    selected?.browser?.focus();
  }
}

function initTabSearch() {
  let input = $("ts-input");
  input.addEventListener("input", () => {
    tsIndex = 0;
    renderTabSearch();
  });
  input.addEventListener("keydown", e => {
    if (e.key === "Enter") {
      e.preventDefault();
      pickTabSearchRow(tsRows[tsIndex]);
    } else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && tsRows.length) {
      e.preventDefault();
      selectTabSearchRow((tsIndex + (e.key === "ArrowDown" ? 1 : -1) + tsRows.length) % tsRows.length);
    }
  });
  input.addEventListener("blur", () => closeTabSearch(false));
  // A click in the list must not take the focus from the search box, which closes the panel.
  $("tabsearch").addEventListener("mousedown", e => {
    if (e.target !== input) {
      e.preventDefault();
    }
  });
}

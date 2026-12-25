/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

// Keyboard shortcuts, context menus, find in page, tab strip gestures and the
// "open in new tab" hook for pages. Everything here is Cold Fox's own.

const { ColdFoxContextHook } = ChromeUtils.importESModule("resource:///modules/ContextParent.sys.mjs");

const closedTabs = []; // this window's, for "reopen closed tab"

function copyText(text) {
  Cc["@mozilla.org/widget/clipboardhelper;1"].getService(Ci.nsIClipboardHelper).copyString(text);
}

// ---------- tab helpers ----------
function selectOffset(delta) {
  if (tabs.length < 2) {
    return;
  }
  let i = tabs.indexOf(selected);
  selectTab(tabs[(i + delta + tabs.length) % tabs.length]);
}

function selectNumber(n) {
  selectTab(n >= 9 ? tabs[tabs.length - 1] : tabs[n - 1] || selected);
}

// Keeps the address of a tab that is closing. Normal windows share a list for tab search
// (ExtBridge); what a private window closed stays with that window and goes with it.
function rememberClosed(tab) {
  let url = tabAddress(tab);
  if (!url || tab.prefs || url.startsWith("chrome:") || url === "about:blank") {
    return;
  }
  let title = tab.browser?.contentTitle || tab.title;
  let closed = PRIVATE ? { url, title, time: Date.now() } : ExtBridge.keepClosed(url, title, Date.now());
  closedTabs.push(closed);
  closedTabs.splice(0, Math.max(0, closedTabs.length - 25));
}

// The other private windows call this too.
function closedEntries() {
  return closedTabs;
}

// Opened again, here or from the list in another window: no longer closed.
function takeClosed(closed) {
  closed.taken = true;
  ExtBridge.dropClosed(closed);
}

function reopenClosedTab() {
  let c;
  do {
    c = closedTabs.pop();
  } while (c?.taken);
  if (c) {
    takeClosed(c);
    newTab(c.url);
  }
}

function duplicateTab(tab) {
  newTab(tabAddress(tab));
}

function closeOthers(tab) {
  selectTab(tab); // first, so no tab on its way out gets opened
  for (let t of [...tabs]) {
    if (t !== tab && !t.pinned) {
      closeTab(t);
    }
  }
}

function closeToTheRight(tab) {
  let i = tabs.indexOf(tab);
  // or closing them one by one would open, and so load, each neighbour on the way
  if (tabs.indexOf(selected) > i) {
    selectTab(tab);
  }
  for (let t of tabs.slice(i + 1)) {
    if (!t.pinned) {
      closeTab(t);
    }
  }
}

// ---------- pinned tabs ----------
// Pinned tabs stay in front, are small, never sleep and come back at every start.
function pinTab(tab, on) {
  // the newly pinned tab goes last among the pinned ones, an unpinned one right after them
  let to = tabs.filter(t => t !== tab && t.pinned).length;
  tab.pinned = on;
  tab.node.toggleAttribute("pinned", on);
  tabs.splice(tabs.indexOf(tab), 1);
  tabs.splice(to, 0, tab);
  placeTabNode(tab, to);
  if (on && tab.sleeping) {
    wake(tab); // not a crashed one
  }
  paintPin(tab);
  savePinned();
  refresh();
}

// Moving a node drops its focus: a tab worked with the keyboard keeps it.
function placeTabNode(tab, to) {
  let focused = document.activeElement === tab.node;
  $("tabs").insertBefore(tab.node, tabs[to + 1]?.node || $("new-tab"));
  if (focused) {
    tab.node.focus();
  }
}

// What a screen reader calls a tab: its title and the states that only show as icons.
function paintTabLabel(tab) {
  let state = [tab.pinned && tr("pinned"), tab.crashed ? tr("crashed") : tab.sleeping && tr("asleep"), tab.muted ? tr("muted") : tab.node.querySelector(".audio") && tr("playing sound")];
  let label = [tab.home || tab.prefs ? tr(tab.title) : tab.title || tab.url, ...state.filter(Boolean)].join(", ");
  if (tab.node.getAttribute("aria-label") !== label) {
    tab.node.setAttribute("aria-label", label);
  }
}

// ---------- the tab strip from the keyboard ----------
// Arrows move along the tabs, Enter or Space shows one, Delete closes it. The menu key
// and Shift+F10 open the tab menu, Ctrl+Shift+PageUp and PageDown move the tab.
function tabKey(tab, e) {
  if (e.ctrlKey || e.altKey || e.metaKey || e.target !== tab.node) {
    return;
  }
  let i = tabs.indexOf(tab);
  let to = {
    ArrowUp: i - 1,
    ArrowLeft: i - 1,
    ArrowDown: i + 1,
    ArrowRight: i + 1,
    Home: 0,
    End: tabs.length - 1,
  }[e.key];
  if (to !== undefined) {
    let next = tabs[(to + tabs.length) % tabs.length];
    next.node.focus();
    next.node.scrollIntoView({ block: "nearest", inline: "nearest" });
  } else if (e.key === "Enter" || e.key === " ") {
    selectTab(tab);
  } else if (e.key === "Delete") {
    closeTab(tab);
  } else {
    return;
  }
  e.preventDefault();
}

function shiftTab(delta) {
  if (!selected) {
    return;
  }
  let pinned = tabs.filter(t => t.pinned).length;
  let min = selected.pinned ? 0 : pinned;
  let max = selected.pinned ? pinned - 1 : tabs.length - 1;
  moveTab(selected, Math.max(min, Math.min(max, tabs.indexOf(selected) + delta)));
  selected.node.scrollIntoView({ block: "nearest", inline: "nearest" });
  if (selected.pinned) {
    savePinned();
  }
}

// The reload button and keys. A crashed tab has no page to reload: it gets a new one.
function reloadSelected() {
  if (selected?.crashed) {
    ColdFoxCrash.reload(selected);
  } else {
    selected?.browser?.reload();
  }
}

// F6 walks the window: a waiting question first, then address bar, tabs, page.
function cyclePanes() {
  let active = document.activeElement;
  let bar = [$("permbar"), $("pwbar"), $("hangbar")].find(b => b && !b.hidden);
  if (bar && !bar.contains(active)) {
    // never onto Allow or Save: one more key press must not answer yes
    globalThis.ColdFoxA11y.from.set(bar, active);
    bar.querySelector(".perm-block, .pw-no, #hang-wait").focus();
  } else if (active === $("urlbar") && selected) {
    selected.node.focus();
  } else if (selected && active?.closest?.("#sidebar")) {
    if (window.ColdFoxPrint?.has(selected.browser)) {
      ColdFoxPrint.focus(selected.browser); // not the page behind the print panel
    } else if (selected.browser && !$("content").hidden) {
      selected.browser.focus();
    } else if (selected.crashed) {
      $("crash-reload").focus();
    } else {
      $(selected.prefs ? "prefs" : "home").querySelector("input, button")?.focus();
    }
  } else {
    $("urlbar").focus();
  }
}

// A pinned tab shows only the first letter of its site, as every tab does in the folded
// list (see sidebar.js).
function paintPin(tab) {
  let letter = "", tip = "";
  if (tab.pinned || document.documentElement.hasAttribute("data-collapsed")) {
    let host = "";
    try {
      host = tab.home || tab.prefs ? "" : Services.io.newURI(ColdFoxReader.pageUrl(tab.url)).host.replace(/^www\./, "");
    } catch (e) {
      // no host in this address
    }
    letter = (host || tab.title || "?")[0].toUpperCase();
    tip = tab.home || tab.prefs ? tr(tab.title) : tab.title || tab.url;
  }
  if ((tab.node.dataset.letter || "") !== letter) {
    tab.node.dataset.letter = letter;
  }
  if (tab.node.title !== tip) {
    tab.node.title = tip;
  }
}

// This window's pinned tabs. The other windows call this too.
function pinnedTabs() {
  return tabs.filter(t => t.pinned).map(t => ({ url: tabAddress(t), title: t.title }));
}

// pinned.json holds the pinned tabs of all windows: [{ url, title }].
// closing is the last normal window on its way out: it still counts.
function savePinned(closing) {
  // Not from a private window: with every normal one closed it would save an empty list.
  if (PRIVATE || !ExtBridge.pinnedReady) {
    return; // ... and not before all of them are back
  }
  // (a window on its way out is already gone from the list of windows)
  let open = [...Services.wm.getEnumerator("coldfox:main")].filter(w => w !== closing && !w.closed);
  let list = [...open, ...(closing ? [closing] : [])].flatMap(w => w.pinnedTabs?.() || []);
  let json = JSON.stringify(list);
  if (json !== ExtBridge.pinnedJson) {
    ExtBridge.pinnedJson = json;
    SafeFile.write(PathUtils.join(PathUtils.profileDir, "pinned.json"), json, ExtBridge.checkPinned).catch(e => {
      ExtBridge.pinnedJson = null; // not written: the next round tries again
      console.error(e);
    });
  }
}

// They come back whatever the start-up setting says. A restored session already holds
// them, so those are only marked.
async function restorePinned() {
  if (PRIVATE) {
    return; // pinned tabs belong to the normal windows
  }
  // A window opened after every other normal one was closed (a private one kept Cold Fox
  // running) brings them back too, or its empty list would be saved over them.
  if (ExtBridge.pinnedReady && [...Services.wm.getEnumerator("coldfox:main")].every(w => w === window || w.closed)) {
    ExtBridge.pinnedReady = false;
    ExtBridge.pinnedSaved = null;
  }
  let first = !ExtBridge.pinnedSaved;
  let reading = (ExtBridge.pinnedSaved ||= ExtBridge.readPinned(SafeFile, PathUtils.join(PathUtils.profileDir, "pinned.json")));
  // tabs that other windows of the session are still going to bring back
  let elsewhere = (ExtBridge.restoreQueue || []).flat().map(t => t.url);
  let saved = await reading;
  if (!saved) {
    // nothing is saved until the pinned tabs are back, so ask again
    if (ExtBridge.pinnedSaved === reading) {
      ExtBridge.pinnedSaved = null;
    }
    setTimeout(restorePinned, 5000);
    return;
  }
  for (let p of saved) {
    if (p.done) {
      continue;
    }
    let tab = tabs.find(t => !t.pinned && t.url === p.url);
    if (!tab && first && !elsewhere.includes(p.url)) {
      tab = newTab(p.url, false, { prefs: p.url === SETTINGS_URL });
      tab.title = p.title || tab.title;
    }
    if (tab) {
      p.done = true;
      pinTab(tab, true);
    }
  }
  if (first) {
    ExtBridge.pinnedReady = true;
  }
  setInterval(savePinned, 5000);
}

let toastTimer = null;
function showToast(text) {
  let t = $("toast");
  t.hidden = false; // first: a hidden live region is not read out
  t.textContent = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 1200);
}

function viewSource() {
  let url = selected?.browser?.currentURI?.spec;
  if (url && /^https?:/.test(url)) {
    newTab("view-source:" + url);
  }
}

function openNewWindow() {
  if (PRIVATE) {
    openPrivateWindow(); // Ctrl+N in a private window stays private
    return;
  }
  Services.ww.openWindow(null, "chrome://coldfox/content/main.xhtml", "_blank", "chrome,dialog=no,all,resizable,width=1280,height=820", null);
}

function openFile() {
  let fp = Cc["@mozilla.org/filepicker;1"].createInstance(Ci.nsIFilePicker);
  fp.init(window.browsingContext, tr("Open file"), Ci.nsIFilePicker.modeOpen);
  fp.appendFilters(Ci.nsIFilePicker.filterHTML | Ci.nsIFilePicker.filterImages | Ci.nsIFilePicker.filterAll);
  fp.open(r => {
    if (r === Ci.nsIFilePicker.returnOK) {
      newTab(Services.io.newFileURI(fp.file).spec);
    }
  });
}

function clearBrowsingData() {
  if (!Services.prompt.confirm(window, tr("Clear browsing data"), tr("Delete history, the list of downloads, typed form entries, saved zoom levels, cookies and cached files? Downloaded files stay."))) {
    return;
  }
  // Saved site icons tell which sites were visited, so they go with the history.
  const { IconStore } = ChromeUtils.importESModule("resource:///modules/ColdFoxIconParent.sys.mjs");
  IconStore.clear().catch(console.error);
  // Copies put aside of damaged files of open and pinned tabs name pages too.
  for (let name of ["session.json", "pinned.json"]) {
    SafeFile.removeCopies(PathUtils.join(PathUtils.profileDir, name)).catch(console.error);
  }
  const C = Ci.nsIClearDataService;
  // CLEAR_DOWNLOADS takes finished, failed and canceled downloads off the list; the files stay.
  // CLEAR_HISTORY: the engine's own history (the one Cold Fox shows is cleared below).
  Services.clearData.deleteData(C.CLEAR_HISTORY | C.CLEAR_COOKIES | C.CLEAR_DOM_QUOTA | C.CLEAR_ALL_CACHES | C.CLEAR_DOWNLOADS, { onDataDeleted() {} });
  const { FormHistory } = ChromeUtils.importESModule("resource://gre/modules/FormHistory.sys.mjs");
  FormHistory.update({ op: "remove" }).catch(console.error); // what was typed into forms
  ColdFoxStore.clearHistory();
  ExtBridge.forgetClosed(); // the recently closed tabs are history too
  SpellCheck.forgetSites();
  SiteZoom.clear();
  showToast("Browsing data cleared");
}

// The downloads and connection cards hang over the same corner as history, bookmarks and
// tab search, and would cover them: opening one side puts the other away.
function closeCards() {
  if (!$("dlpanel").hidden) {
    ColdFoxDownloads.close?.();
  }
  ColdFoxSecurity.closeCard?.();
}

// A history, bookmarks or tab search panel someone is in: nothing pops up over it.
function dropDownOpen() {
  return ["hist", "bookmarks", "tabsearch"].some(id => !$(id).hidden);
}

function closeDropDowns() {
  closeHistory();
  closeTabSearch();
  let box = $("bookmarks");
  if (!box.hidden) {
    globalThis.ColdFoxA11y?.closing(box);
    box.hidden = true;
  }
  ColdFoxSecurity.closeCard?.();
}

function toggleBookmarksPanel() {
  leaveFullScreen();
  closeHistory();
  let box = $("bookmarks");
  let showing = !box.hidden;
  if (showing) {
    globalThis.ColdFoxA11y?.closing(box);
  }
  box.hidden = showing;
  if (!showing) {
    closeCards();
    renderBookmarks();
    globalThis.ColdFoxA11y?.opened(box, box.querySelector("[data-press]"));
  }
}

// ---------- sound in tabs ----------
// A speaker on the tabs that play sound; click it, or use the tab menu, to mute.
function paintAudio(tab) {
  let media = tab.browser?.browsingContext?.mediaController;
  if (media && media !== tab.media) {
    // a new page process (first load, woken tab): follow it and keep the tab muted
    tab.media = media;
    media.addEventListener("audiblechange", () => paintAudio(tab));
    if (tab.muted) {
      media.mute();
    }
  }
  // muted pages do not count as audible, so a muted tab keeps its speaker
  let state = tab.muted ? "muted" : media?.isAudible ? "playing" : "";
  let button = tab.node.querySelector(".audio");
  if (!state) {
    if (button) {
      button.remove();
      paintTabLabel(tab);
    }
    return;
  }
  if (!button) {
    button = el("button", { class: "audio", type: "button", tabindex: "-1" });
    button.addEventListener("click", e => {
      e.stopPropagation(); // muting a tab does not switch to it
      closeMenu();
      toggleMute(tab);
    });
    tab.node.insertBefore(button, tab.node.querySelector(".close"));
  }
  if (button.dataset.state !== state) {
    button.dataset.state = state;
    button.textContent = state === "muted" ? "\uE74F" : "\uE767";
    button.title = state === "muted" ? "Unmute tab" : "Mute tab";
    button.setAttribute("aria-label", button.title);
    paintTabLabel(tab);
  }
}

function toggleMute(tab) {
  tab.muted = !tab.muted;
  let media = tab.browser?.browsingContext?.mediaController;
  if (tab.muted) {
    media?.mute();
  } else {
    media?.unmute();
  }
  paintAudio(tab);
}

// ---------- find in page ----------
const PREF_FIND_CASE = "coldfox.find.case";
const PREF_FIND_ALL = "findbar.highlightAll"; // the engine's highlighter reads this one itself

// The two switches of the find bar, as chosen last (in any window).
function paintFindOptions() {
  $("find-case").setAttribute("aria-pressed", String(Services.prefs.getBoolPref(PREF_FIND_CASE, false)));
  $("find-all").setAttribute("aria-pressed", String(Services.prefs.getBoolPref(PREF_FIND_ALL, false)));
}

function toggleFindCase() {
  Services.prefs.setBoolPref(PREF_FIND_CASE, !Services.prefs.getBoolPref(PREF_FIND_CASE, false));
  paintFindOptions();
  runFind(false, false);
}

function toggleFindAll() {
  let on = !Services.prefs.getBoolPref(PREF_FIND_ALL, false);
  Services.prefs.setBoolPref(PREF_FIND_ALL, on);
  paintFindOptions();
  let text = $("find-input").value;
  try {
    let finder = selected?.browser?.finder;
    finder?.onHighlightAllChange(on);
    if (text) {
      finder?.highlight(on, text, false);
    }
  } catch (e) {
    // no finder yet
  }
}

// What the last search said: the count and the red field.
function clearFindStatus() {
  $("find-count").textContent = "";
  $("find-input").removeAttribute("bad");
  $("find-input").removeAttribute("aria-invalid");
}

function clearFindMarks(browser) {
  try {
    browser?.finder.removeSelection();
    browser?.finder.highlight(false, "", false);
  } catch (e) {
    // no finder yet
  }
}

function openFind() {
  leaveFullScreen();
  globalThis.ColdFoxScreenshot?.close(); // it would hide what is found
  let bar = $("findbar");
  paintFindOptions();
  bar.hidden = false;
  $("find-input").focus();
  $("find-input").select();
}

function closeFind() {
  $("findbar").hidden = true;
  clearFindMarks(selected?.browser);
  selected?.browser?.focus();
}

// The find bar stays open across tabs, but not the other tab's count and highlights. A
// tab drawn by Cold Fox itself has nothing to search.
function resetFind(previous, tab) {
  clearFindMarks(previous?.browser);
  clearFindStatus();
  if (!tab.browser) {
    $("findbar").hidden = true;
  }
}

function runFind(backwards, again) {
  let b = selected?.browser;
  let text = $("find-input").value;
  if (!text) {
    clearFindStatus();
    clearFindMarks(b); // the box was emptied: nothing is left to mark
    return;
  }
  if (!b) {
    return;
  }
  let finder = b.finder;
  if (!finder._cfListener) {
    // Answers arrive late: not for a tab that is off screen or for older text.
    let stale = r => b !== selected?.browser || (r.searchString !== undefined && r.searchString !== $("find-input").value);
    finder._cfListener = {
      onFindResult(r) {
        if (stale(r)) {
          return;
        }
        $("find-count").textContent = r.result === Ci.nsITypeAheadFind.FIND_NOTFOUND ? "Not found" : "";
        $("find-input").toggleAttribute("bad", r.result === Ci.nsITypeAheadFind.FIND_NOTFOUND);
        $("find-input").setAttribute("aria-invalid", String(r.result === Ci.nsITypeAheadFind.FIND_NOTFOUND));
      },
      onMatchesCountResult(r) {
        if (stale(r)) {
          return;
        }
        // past its limit the engine stops counting and says -1
        if (r.total === -1) {
          $("find-count").textContent = tr("More than {n}", { n: r.limit });
        } else if (r.total > 0) {
          $("find-count").textContent = tr("{current} of {total}", { current: r.current, total: r.total });
        }
      },
      onHighlightFinished() {},
      onCurrentSelection() {},
      onFindbarClose() {},
      onFindbarOpen() {},
    };
    finder.addResultListener(finder._cfListener);
  }
  finder.caseSensitive = Services.prefs.getBoolPref(PREF_FIND_CASE, false);
  // The engine counts and highlights the matches itself after each search.
  if (again) {
    finder.findAgain(text, backwards, false, false);
  } else {
    finder.fastFind(text, false, false);
  }
}

// ---------- context menus ----------
function closeMenu() {
  let menu = $("ctxmenu");
  if (!menu.hidden) {
    globalThis.ColdFoxA11y?.closing(menu);
    menu.hidden = true;
  }
  globalThis.ColdFoxExt?.closed();
}

// again: the same menu drawn anew (a submenu, or an extension changed its entries).
// Extensions' entries (see extmenus.js) may have an icon or letter, a check mark and
// a submenu (sub); their texts only ever go in as text.
function showMenu(items, x, y, again) {
  let menu = $("ctxmenu");
  let from = again && globalThis.ColdFoxA11y?.from.get(menu);
  if (!again) {
    globalThis.ColdFoxExt?.closed();
  }
  menu.replaceChildren(...items.map(it => {
    if (it.sep) {
      return el("div", { class: "sep", role: "separator" });
    }
    let b = el("button", { type: "button", class: "item", role: it.role || "menuitem", tabindex: "-1", text: it.label });
    let hint = it.sub ? "\u203a" : it.checked ? "\u2713" : it.hint;
    if (hint) {
      b.append(el("span", { class: "hint", text: hint }));
      // or the two run together
      b.setAttribute("aria-label", (it.raw || it.extension ? it.label : tr(it.label)) + (it.sub ? tr(", submenu") : it.checked ? "" : ", " + tr(hint)));
    }
    if (it.role) {
      b.setAttribute("aria-checked", String(!!it.checked));
    }
    if (it.icon) {
      b.append(el("img", { class: "mico", src: it.icon, alt: "" }));
    } else if (it.letter) {
      b.append(el("span", { class: "mico", "aria-hidden": "true", text: it.letter }));
    }
    if (it.title) {
      b.title = it.title;
    }
    if (it.raw || it.extension) {
      b.setAttribute("data-raw", ""); // not ours to translate
    }
    if (it.sub) {
      b.classList.add("sub");
      b.setAttribute("aria-haspopup", "menu");
    }
    if (it.back) {
      b.classList.add("back");
    }
    b.disabled = !!it.disabled;
    b.addEventListener("click", e => {
      let next = it.back || (it.sub && [{ label: "\u2039 Back", back: items }, { sep: true }, ...it.sub]);
      if (next) {
        e.stopPropagation(); // this button is gone before the click reaches the document
        showMenu(next, x, y, true);
        return;
      }
      closeMenu();
      if (it.extension) {
        it.action(e);
      } else {
        it.action();
      }
    });
    return b;
  }));
  menu.hidden = false;
  if (!again) {
    sfx("menu");
  }
  let w = menu.offsetWidth, h = menu.offsetHeight;
  menu.style.left = Math.max(4, Math.min(x, window.innerWidth - w - 4)) + "px";
  menu.style.top = Math.max(4, Math.min(y, window.innerHeight - h - 4)) + "px";
  globalThis.ColdFoxA11y?.opened(menu, menu.querySelector(".item:not(:disabled)"));
  if (from) {
    globalThis.ColdFoxA11y.from.set(menu, from); // closing still goes back to where it was
  }
}

function tabMenu(tab, e) {
  let i = tabs.indexOf(tab);
  let own = [
    { label: "New tab", hint: "Ctrl+T", action: () => newTab() },
    { label: "New private window", hint: "Ctrl+Shift+P", action: openPrivateWindow },
    { sep: true },
    { label: tab.pinned ? "Unpin tab" : "Pin tab", action: () => pinTab(tab, !tab.pinned) },
    { label: "Reload tab", hint: "Ctrl+R", disabled: !tab.browser && !tab.crashed, action: () => tab.crashed ? ColdFoxCrash.reload(tab) : ColdFoxSecurity.problem(tab) ? ColdFoxSecurity.retry(tab) : tab.browser.reload() },
    { label: "Duplicate tab", action: () => duplicateTab(tab) },
    { label: tab.sleeping && !tab.crashed ? "Wake tab" : "Put tab to sleep", disabled: !!tab.crashed || (!tab.sleeping && (tabs.length < 2 || !tab.browser)), action: () => {
      if (tab.sleeping) {
        selectTab(tab);
      } else {
        sleepByHand(tab, tabs[i === tabs.length - 1 ? i - 1 : i + 1]);
      }
    } },
    { label: ColdFoxStore.isBookmarked(ColdFoxReader.pageUrl(tab.url)) ? "Remove bookmark" : "Bookmark tab", hint: "Ctrl+D", disabled: !canBookmark(ColdFoxReader.pageUrl(tab.url)), action: () => {
      ColdFoxStore.toggleBookmark(tab.title, ColdFoxReader.pageUrl(tab.url));
      renderStar();
      renderBookmarks();
    } },
    { label: tab.muted ? "Unmute tab" : "Mute tab", action: () => toggleMute(tab) },
    { sep: true },
    { label: "Close tab", hint: "Ctrl+W", action: () => closeTab(tab) },
    { label: "Close other tabs", disabled: !tabs.some(t => t !== tab && !t.pinned), action: () => closeOthers(tab) },
    { label: "Close tabs to the right", disabled: !tabs.slice(i + 1).some(t => !t.pinned), action: () => closeToTheRight(tab) },
    { label: "Reopen closed tab", hint: "Ctrl+Shift+T", disabled: !closedTabs.length, action: reopenClosedTab },
  ].filter(it => !(tab.pinned && it.label === "Put tab to sleep"));
  if (globalThis.ColdFoxExt) {
    let ctx = { tab, onTab: true, viewType: "tab", pageUrl: tabAddress(tab) || tab.url };
    ColdFoxExt.show(ctx, entries => (entries.length ? [...own, { sep: true }, ...entries] : own), e.clientX, e.clientY);
  } else {
    showMenu(own, e.clientX, e.clientY);
  }
}

// A link or picture address comes from the page, so it may only lead where the page itself
// could go: never to browser pages or files on this PC, and a link never to a script.
// allowData lets data: and the like through, for pictures and for saving to a file.
function pageMayOpen(principal, url, { allowData = false } = {}) {
  let ssm = Services.scriptSecurityManager;
  let flags = ssm.DISALLOW_SCRIPT | ssm.DONT_REPORT_ERRORS | (allowData ? 0 : ssm.DISALLOW_INHERIT_PRINCIPAL);
  try {
    ssm.checkLoadURIWithPrincipal(principal, Services.io.newURI(url), flags);
    return true;
  } catch (e) {
    return false;
  }
}

function pageMenu(browser, d) {
  let x = d.screenX - window.mozInnerScreenX, y = d.screenY - window.mozInnerScreenY;
  let cmd = name => clickedFrame(browser, d)?.getActor("ColdFoxContext").sendAsyncMessage("cmd", name);
  let items = [];
  let principal = d.principal;
  if (d.linkURL) {
    let open = pageMayOpen(principal, d.linkURL);
    // Saving opens nothing, so a page's data: download (a CSV export) is fine.
    let save = pageMayOpen(principal, d.linkURL, { allowData: true });
    items.push(
      { label: "Open link in new tab", disabled: !open, action: () => newTab(d.linkURL, false, { principal }) },
      { label: "Copy link address", action: () => copyText(d.linkURL) },
      { label: "Save link as file", disabled: !save, action: () => ColdFoxDownloads.saveUrl(d.linkURL) },
      { label: "Bookmark link", disabled: !open, action: () => { ColdFoxStore.toggleBookmark(d.linkText, d.linkURL); renderBookmarks(); } },
      { sep: true });
  }
  if (d.imageURL) {
    let open = pageMayOpen(principal, d.imageURL, { allowData: true });
    items.push(
      { label: "Open image in new tab", disabled: !open, action: () => newTab(d.imageURL, false, { principal }) },
      { label: "Copy image address", action: () => copyText(d.imageURL) },
      { label: "Save image", disabled: !open, action: () => ColdFoxDownloads.saveUrl(d.imageURL) },
      { sep: true });
  }
  if (d.media) {
    items.push(...mediaItems(browser, d, cmd), { sep: true });
  }
  if (d.editable) {
    let spell = d.spelling ? spellingItems(browser, d) : { suggestions: [], options: [] };
    items.push(...spell.suggestions, ...textItems(d, cmd), { sep: true }, ...spell.options);
  } else if (d.selection) {
    let short = d.selection.length > 28 ? d.selection.slice(0, 28) + "..." : d.selection;
    items.push(
      { label: "Copy", hint: "Ctrl+C", action: () => cmd("cmd_copy") },
      { label: tr("Search for \u201c{text}\u201d", { text: short }), action: async () => newTab(await searchUrl(d.selection)) },
      { sep: true });
  }
  // The page's own entries show when nothing in particular was clicked.
  if (!(d.linkURL || d.imageURL || d.media || d.editable || d.selection)) {
    let web = /^https?:/.test(browser.currentURI?.spec);
    items.push(
      { label: "Back", hint: "Alt+\u2190", disabled: !browser.canGoBack, action: () => browser.goBack() },
      { label: "Forward", hint: "Alt+\u2192", disabled: !browser.canGoForward, action: () => browser.goForward() },
      { label: "Reload", hint: "Ctrl+R", action: () => browser.reload() },
      { sep: true },
      { label: "Bookmark page", hint: "Ctrl+D", action: () => $("star").click() },
      { label: "Save page", hint: "Ctrl+S", action: () => ColdFoxPageTools.save() },
      { label: "Print\u2026", hint: "Ctrl+P", action: () => ColdFoxPrint.print() },
      { label: "Take screenshot", hint: "Ctrl+Shift+S", action: () => ColdFoxScreenshot.start() },
      { sep: true },
      { label: "Select all", hint: "Ctrl+A", action: () => cmd("cmd_selectAll") },
      { label: "Find in page", hint: "Ctrl+F", action: openFind },
      { label: "Reader view", hint: "F9", disabled: $("reader-btn").hidden, action: () => ColdFoxReader.toggle() },
      { label: "View page source", hint: "Ctrl+U", disabled: !web, action: viewSource },
      { sep: true });
  }
  items.push({ label: "Inspect element", action: () => ColdFoxDevTools.inspect(clickedFrame(browser, d)?.getActor("ColdFoxContext")) });
  addLinkAndImageItems(items, browser, d, cmd);
  let ctx = globalThis.ColdFoxExt?.pageContext(browser, d);
  if (ctx) {
    // extensions' entries go before "Inspect element", which stays last
    ColdFoxExt.show(ctx, entries => (entries.length ? [...items.slice(0, -1), ...entries, { sep: true }, items.at(-1)] : items), x, y);
  } else {
    showMenu(items, x, y);
  }
}

// The frame that was clicked (an iframe has its own), as long as it is still part of this tab.
function clickedFrame(browser, d) {
  let bc = d.frame ? BrowsingContext.get(d.frame) : browser.browsingContext;
  return bc?.top.id === browser.browsingContext.id ? bc.currentWindowGlobal : null;
}

// An address found in a page is the page's choice: use it only where that page could go
// itself. The principal is read on our side of the process boundary, never sent by the page.
function pageCanReach(principal, url, extraFlags = 0) {
  let ssm = Services.scriptSecurityManager;
  try {
    ssm.checkLoadURIWithPrincipal(principal, Services.io.newURI(url), ssm.DISALLOW_SCRIPT | ssm.DONT_REPORT_ERRORS | extraFlags);
    return true;
  } catch (e) {
    return false;
  }
}

// "Open link in new window" and "Copy image", each next to its siblings above.
function addLinkAndImageItems(items, browser, d, cmd) {
  let insert = (next, offset, item) => {
    let i = items.findIndex(it => it.label === next);
    if (i >= 0) {
      items.splice(i + offset, 0, item);
    }
  };
  if (d.linkURL) {
    let principal = d.principal;
    let open = !!principal && pageCanReach(principal, d.linkURL, Services.scriptSecurityManager.DISALLOW_INHERIT_PRINCIPAL);
    insert("Open link in new tab", 1, { label: "Open link in new window", disabled: !open, action: () => openLinkWindow(d.linkURL, principal) });
  }
  if (d.imageURL) {
    // The picture itself, not its address. Nothing to copy until it has loaded.
    insert("Copy image address", 0, { label: "Copy image", disabled: !d.imageReady, action: () => cmd("copyImage") });
  }
}

function mediaItems(browser, d, cmd) {
  let { url, paused, muted, loop } = d.media;
  let kind = d.media.kind === "audio" ? "audio" : "video";
  let items = [
    { label: paused ? "Play" : "Pause", action: () => cmd(paused ? "play" : "pause") },
    { label: muted ? "Unmute" : "Mute", action: () => cmd(muted ? "unmute" : "mute") },
    { label: "Loop", hint: loop ? "on" : "", action: () => cmd(loop ? "unloop" : "loop") },
  ];
  if (kind === "video") {
    items.push({ label: "Picture in picture", hint: d.media.pip ? "on" : "Ctrl+Shift+]", disabled: !d.media.ready, action: () => cmd("pip") });
  }
  // Streams (blob:) come without an address: it would mean nothing outside the page.
  if (url) {
    let principal = d.principal;
    items.push(
      { label: tr(kind === "audio" ? "Copy audio address" : "Copy video address"), action: () => copyText(url) },
      { label: tr(kind === "audio" ? "Save audio" : "Save video"), disabled: !(principal && pageCanReach(principal, url)), action: () => ColdFoxDownloads.saveUrl(url) });
  }
  return items;
}

function textItems(d, cmd) {
  let edit = (label, hint, name) => ({ label, hint, disabled: !d.can?.[name], action: () => cmd(name) });
  return [
    edit("Undo", "Ctrl+Z", "cmd_undo"),
    edit("Redo", "Ctrl+Y", "cmd_redo"),
    { sep: true },
    edit("Cut", "Ctrl+X", "cmd_cut"),
    edit("Copy", "Ctrl+C", "cmd_copy"),
    edit("Paste", "Ctrl+V", "cmd_paste"),
    edit("Delete", "", "cmd_delete"),
    { sep: true },
    { label: "Select all", hint: "Ctrl+A", action: () => cmd("cmd_selectAll") },
  ];
}

// For a checked field: what goes above the editing commands, and what goes below them.
function spellingItems(browser, d) {
  let send = data => clickedFrame(browser, d)?.getActor("ColdFoxContext").sendAsyncMessage("spell", data);
  let { word, suggestions } = d.spelling;
  let above = [];
  if (word) {
    above = suggestions.length
      ? suggestions.map(s => ({ label: String(s), raw: true, action: () => send({ replace: String(s) }) }))
      : [{ label: "No suggestions", disabled: true }];
    above.push({ label: "Add to dictionary", action: () => {
      SpellCheck.addWord(word);
      send({});
    } }, { sep: true });
  }
  let installed = SpellCheck.installed();
  if (!installed.length) {
    return { suggestions: [], options: [] };
  }
  let on = !!Services.prefs.getIntPref("layout.spellcheckDefault", 1);
  let setting = Services.prefs.getStringPref("coldfox.spell.languages", "");
  let active = activeDictionaries(installed, setting);
  let options = [{ label: "Check spelling", hint: on ? "on" : "off", action: () => {
    Services.prefs.setIntPref("layout.spellcheckDefault", on ? 0 : 1);
    send({});
  } }];
  if (on && installed.length > 1) {
    options.push(...installed.map(code => ({
      label: tr("Check in {language}", { language: SpellCheck.name(code, ColdFoxL10n.locale) }),
      hint: active.includes(code) ? "on" : "",
      disabled: active.length === 1 && active[0] === code,
      action: () => {
        Services.prefs.setStringPref("coldfox.spell.languages", toggledLanguages(installed, setting, code));
        send({});
      },
    })));
  }
  options.push({ sep: true });
  return { suggestions: above, options };
}

// The new window gets the link and the clicked frame's principal as its second argument.
function openLinkWindow(url, principal) {
  window.openDialog("chrome://coldfox/content/main.xhtml", "_blank", "chrome,dialog=no,all,resizable,width=1280,height=820" + (PRIVATE ? ",private" : ""), "", { url, principal });
}

// In that window: the link takes the place of the empty start tab, loaded with the
// principal of the page it came from, not with ours.
function showLinkedTab({ url, principal }) {
  let start = tabs.find(t => t.home);
  let tab = newTab(null, true, { noLoad: true });
  tab.url = url;
  tab.browser.loadURI(Services.io.newURI(url), { triggeringPrincipal: principal });
  if (start) {
    closeTab(start);
  }
}

// ---------- keyboard ----------
// Tabs, windows, full screen and developer tools always answer to Cold Fox, so no page
// can trap you. Every other shortcut goes to the page first, which keeps it for itself
// with preventDefault(). Returns true while the browser has to stay out of it.
function pageComesFirst(e) {
  if (e.isReplyEventFromRemoteContent) {
    return e.defaultPrevented;
  }
  // Ctrl with Alt is how AltGr types letters on some keyboards, not a shortcut.
  let shortcut = e.ctrlKey !== e.altKey || /^F\d+$/.test(e.key);
  let ours = /^(F4|F6|F11|F12)$/.test(e.key) ||
    (e.ctrlKey && /^([twn]|Tab|PageUp|PageDown)$/i.test(e.key)) ||
    (e.ctrlKey && e.shiftKey && /^(i|p|Delete)$/i.test(e.key));
  if (!shortcut || ours || !e.target.isRemoteBrowser) {
    return false;
  }
  e.requestReplyFromRemoteContent(); // onKey runs again once the page has seen the key
  return true;
}

function onKey(e) {
  if (pageComesFirst(e)) {
    return;
  }
  let ctrl = e.ctrlKey && !e.altKey;
  let k = e.key;
  let handled = true;
  // An open menu takes the arrows, also when the pointer opened it and the focus stayed.
  if (!$("ctxmenu").hidden && !e.ctrlKey && !e.altKey) {
    // Right and Left go into a submenu and back out of it.
    let step = k === "ArrowRight" ? document.activeElement?.closest?.("#ctxmenu .item.sub") : k === "ArrowLeft" ? $("ctxmenu").querySelector(".item.back") : null;
    if (step) {
      step.click();
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (k === "Tab" || globalThis.ColdFoxA11y?.arrows($("ctxmenu"), k)) {
      if (k === "Tab") {
        closeMenu();
      }
      e.preventDefault();
      e.stopPropagation();
      return;
    }
  }
  if (e.key === "Escape") {
    if (!$("ctxmenu").hidden) {
      closeMenu();
    } else if (globalThis.ColdFoxScreenshot?.panel) {
      ColdFoxScreenshot.close();
    } else if (!$("tabsearch").hidden) {
      closeTabSearch();
    } else if (!$("formpopup").hidden) {
      handled = false; // the list under a field goes first: the page closes it
    } else if (e.target.classList?.contains("bm-name")) {
      handled = false; // the folder name field cancels itself
    } else if (!$("findbar").hidden) {
      closeFind();
    } else if (!$("hist").hidden) {
      closeHistory();
    } else if (!$("bookmarks").hidden) {
      globalThis.ColdFoxA11y?.closing($("bookmarks"));
      $("bookmarks").hidden = true;
    } else if (e.target.ownerDocument === document && window.ColdFoxPrint?.has(selected?.browser)) {
      ColdFoxPrint.close(selected.browser); // inside the print panel Esc is the panel's own
    } else {
      handled = false;
      selected?.browser?.stop();
    }
  } else if ((k === "F5" && !ctrl) || (ctrl && !e.shiftKey && k.toLowerCase() === "r")) {
    reloadSelected();
  } else if ((ctrl && e.shiftKey && k.toLowerCase() === "r") || (ctrl && k === "F5")) {
    if (selected?.crashed) {
      ColdFoxCrash.reload(selected);
    } else {
      selected?.browser?.reloadWithFlags(Ci.nsIWebNavigation.LOAD_FLAGS_BYPASS_CACHE);
    }
  } else if (k === "F6" && !ctrl && !e.altKey) {
    leaveFullScreen(); // the address bar, tabs and questions it walks to are not drawn
    cyclePanes();
  } else if ((k === "F4" && !e.altKey && !e.ctrlKey) || (ctrl && !e.shiftKey && (k.toLowerCase() === "l" || k.toLowerCase() === "k" || k.toLowerCase() === "e")) || (e.altKey && !e.ctrlKey && !e.shiftKey && k.toLowerCase() === "d")) {
    leaveFullScreen();
    $("urlbar").focus();
  } else if (e.altKey && !e.ctrlKey && k === "ArrowLeft") {
    goBack(selected);
  } else if (e.altKey && !e.ctrlKey && k === "ArrowRight") {
    selected?.browser?.goForward();
  } else if (e.altKey && !e.ctrlKey && k === "Home") {
    let tab = selected;
    homeAddress().then(url => load(tab, url)).catch(console.error);
  } else if (k === "F9" && !ctrl && !e.altKey && !e.shiftKey) {
    ColdFoxReader.toggle();
  } else if (k === "F11") {
    window.fullScreen = !window.fullScreen;
  } else if (k === "F3" || (ctrl && k.toLowerCase() === "g")) {
    if ($("find-input").value) {
      leaveFullScreen();
      paintFindOptions();
      $("findbar").hidden = false; // the search shows where it is, also after Esc
      runFind(e.shiftKey, true);
    } else {
      openFind();
    }
  } else if (ctrl && !e.shiftKey && k.toLowerCase() === "j") {
    ColdFoxDownloads.toggle();
  } else if (k === "F12") {
    ColdFoxDevTools.toggle();
  } else if (!ctrl) {
    handled = false;
  } else if (e.shiftKey && (k === "]" || k === "}")) {
    ColdFoxPip.toggle();
  } else if (!e.shiftKey && k.toLowerCase() === "t") {
    newTab();
    $("urlbar").focus();
  } else if (e.shiftKey && k.toLowerCase() === "t") {
    reopenClosedTab();
  } else if (e.shiftKey && k.toLowerCase() === "a") {
    toggleTabSearch();
  } else if (!e.shiftKey && (k.toLowerCase() === "w" || k === "F4")) {
    if (selected) {
      closeTab(selected);
    }
  } else if (e.shiftKey && k.toLowerCase() === "w") {
    ColdFoxDownloads.closeWindow().catch(console.error);
  } else if (e.shiftKey && (k === "PageDown" || k === "PageUp")) {
    shiftTab(k === "PageUp" ? -1 : 1);
  } else if (k === "Tab" || k === "PageDown" || k === "PageUp") {
    selectOffset(k === "PageUp" || (k === "Tab" && e.shiftKey) ? -1 : 1);
  } else if (/^[1-9]$/.test(k) && !e.shiftKey) {
    selectNumber(Number(k));
  } else if (!e.shiftKey && k.toLowerCase() === "d") {
    $("star").click();
  } else if (e.shiftKey && k.toLowerCase() === "o") {
    toggleBookmarksPanel();
  } else if (!e.shiftKey && k.toLowerCase() === "h") {
    toggleHistory();
  } else if (e.shiftKey && k === "Delete") {
    clearBrowsingData();
  } else if (!e.shiftKey && k.toLowerCase() === "f") {
    openFind();
  } else if (e.shiftKey && k.toLowerCase() === "i") {
    ColdFoxDevTools.toggle();
  } else if (!e.shiftKey && k.toLowerCase() === "p") {
    ColdFoxPrint.print();
  } else if (e.shiftKey && k.toLowerCase() === "p") {
    openPrivateWindow();
  } else if (!e.shiftKey && k.toLowerCase() === "s") {
    ColdFoxPageTools.save();
  } else if (e.shiftKey && k.toLowerCase() === "s") {
    ColdFoxScreenshot.start();
  } else if (!e.shiftKey && k.toLowerCase() === "u") {
    viewSource();
  } else if (!e.shiftKey && k.toLowerCase() === "n") {
    openNewWindow();
  } else if (!e.shiftKey && k.toLowerCase() === "o") {
    openFile();
  } else if (k === "," ) {
    openSettings();
  } else if (k === "+" || k === "=" ) {
    zoomBy(1);
  } else if (k === "-" || k === "_") {
    zoomBy(-1);
  } else if (k === "0") {
    zoomBy(0);
  } else {
    handled = false;
  }
  // Only what Cold Fox leaves free can be an extension's shortcut.
  if (!handled && globalThis.ColdFoxExt?.key(e)) {
    handled = true;
  }
  if (handled) {
    e.preventDefault();
    e.stopPropagation();
  }
}

// ---------- pages that open new tabs (target=_blank, window.open) ----------
function installBrowserDOMWindow() {
  const NB = Ci.nsIBrowserDOMWindow;
  const open = (uri, params, withLoad, nextRemoteTabId) => {
    let tab = newTab(null, where !== NB.OPEN_NEWTAB_BACKGROUND, {
      nextRemoteTabId,
      openWindowInfo: params?.openWindowInfo,
      noLoad: !withLoad,
    });
    if (withLoad && uri) {
      tab.browser.loadURI(uri, { triggeringPrincipal: params?.triggeringPrincipal || SYSTEM_PRINCIPAL });
    }
    return tab.browser;
  };
  let where = NB.OPEN_NEWTAB;
  window.browserDOMWindow = {
    QueryInterface: ChromeUtils.generateQI(["nsIBrowserDOMWindow"]),
    // Pages in this process (extensions' own: popups, sidebars, their tabs) come here for
    // window.open and target=_blank. The engine loads the page itself once it has the tab.
    createContentWindow(uri, openWindowInfo, w) {
      if (w === NB.OPEN_PRINT_BROWSER) {
        return ColdFoxPrint.printForPage(openWindowInfo).browsingContext;
      }
      where = w;
      return open(uri, { openWindowInfo }, false).browsingContext;
    },
    createContentWindowInFrame(uri, params, w, flags, nextRemoteTabId) {
      if (w === NB.OPEN_PRINT_BROWSER) {
        return ColdFoxPrint.printForPage(params.openWindowInfo);
      }
      where = w;
      return open(uri, params, false, nextRemoteTabId);
    },
    // unlike the InFrame pair, the principal comes as an argument of its own
    openURI(uri, openWindowInfo, w, flags, triggeringPrincipal) {
      where = w;
      return open(uri, { openWindowInfo, triggeringPrincipal }, true).browsingContext;
    },
    openURIInFrame(uri, params, w) {
      where = w;
      return open(uri, params, true);
    },
    canClose() {
      return true;
    },
    get tabCount() {
      return tabs.length;
    },
  };
}

// ---------- drag tabs to reorder them ----------
function moveTab(tab, to) {
  let from = tabs.indexOf(tab);
  if (from < 0 || to === from) {
    return;
  }
  tabs.splice(from, 1);
  tabs.splice(to, 0, tab);
  // Putting a node back into the page would replay its entrance animation.
  tab.node.classList.add("moved");
  placeTabNode(tab, to);
}

// Where the dragged tab belongs for this pointer position. Pinned tabs stay in front.
function dropIndex(tab, x, y) {
  let top = document.documentElement.dataset.layout === "top";
  let rail = document.documentElement.hasAttribute("data-collapsed");
  let others = tabs.filter(t => t !== tab);
  let to = others.findIndex(t => {
    let r = t.node.getBoundingClientRect();
    if (top) {
      return x < r.left + r.width / 2;
    }
    // compact pinned tabs of the sidebar sit side by side, in the folded list they do not
    if (t.pinned && !rail) {
      return y < r.top || (y <= r.bottom && x < r.left + r.width / 2);
    }
    return y < r.top + r.height / 2;
  });
  let pinned = others.filter(t => t.pinned).length;
  to = to < 0 ? others.length : to;
  return tab.pinned ? Math.min(to, pinned) : Math.max(to, pinned);
}

function initTabDrag() {
  let drag = null;
  const drop = () => {
    drag?.tab.node.classList.remove("dragging");
    drag = null;
  };
  $("tabs").addEventListener("mousedown", e => {
    let node = e.target.closest(".tab");
    // A click shows a tab but must not leave the focus on it, or the arrow keys would
    // walk the tabs instead of scrolling the page.
    if (node && !e.target.closest("button")) {
      e.preventDefault();
      document.activeElement?.blur?.();
    }
    let tab = tabs.find(t => t.node === node);
    if (e.button === 0 && tab && !e.target.closest("button")) {
      drag = { tab, x: e.clientX, y: e.clientY, moved: false };
    }
  });
  window.addEventListener("mousemove", e => {
    if (!drag) {
      return;
    }
    // the button may have been released where we could not see it, or the tab closed
    if (!(e.buttons & 1) || !tabs.includes(drag.tab)) {
      drop();
      return;
    }
    if (!drag.moved) {
      // a click with a shaky hand is not a drag
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 6) {
        return;
      }
      drag.moved = true;
      drag.tab.node.classList.add("dragging");
      selectTab(drag.tab);
    }
    moveTab(drag.tab, dropIndex(drag.tab, e.clientX, e.clientY));
    drag.tab.node.scrollIntoView({ block: "nearest", inline: "nearest" });
  });
  window.addEventListener("mouseup", drop);
}

// ---------- wiring ----------
function initUI() {
  try {
    SpellCheck.start();
  } catch (e) {
    console.error(e);
  }
  initTabDrag();
  initSidebar();
  initBookmarks();
  window.addEventListener("keydown", onKey, true);
  document.addEventListener("click", e => {
    if (!e.target.closest("#ctxmenu")) {
      closeMenu();
    }
  });
  window.addEventListener("blur", closeMenu);
  $("find-input").addEventListener("input", () => runFind(false, false));
  $("find-input").addEventListener("keydown", e => {
    if (e.key === "Enter") {
      runFind(e.shiftKey, true);
      e.preventDefault();
    }
  });
  $("find-prev").addEventListener("click", () => runFind(true, true));
  $("find-next").addEventListener("click", () => runFind(false, true));
  $("find-close").addEventListener("click", closeFind);
  $("find-case").addEventListener("click", toggleFindCase);
  $("find-all").addEventListener("click", toggleFindAll);
  document.addEventListener("click", e => {
    if (e.target.closest("button")) {
      sfx("tick");
    }
  }, true);
  $("tabs").addEventListener("contextmenu", e => {
    let node = e.target.closest(".tab");
    let tab = tabs.find(t => t.node === node);
    if (tab) {
      e.preventDefault();
      tabMenu(tab, e);
    }
  });
  // Middle button closes a tab; the wheel over the strip switches tabs.
  $("tabs").addEventListener("auxclick", e => {
    let node = e.target.closest(".tab");
    let tab = tabs.find(t => t.node === node);
    if (e.button === 1 && tab) {
      e.preventDefault();
      closeTab(tab);
    } else if (e.button === 1 && e.target.closest("#tabs") && !e.target.closest("#new-tab")) {
      newTab();
    }
  });
  $("tabs").addEventListener("wheel", e => {
    e.preventDefault();
    selectOffset((e.deltaY || e.deltaX) > 0 ? 1 : -1);
  }, { passive: false });
  initZoom();
  setTimeout(restorePinned); // once initChrome has made this window's tabs
  installBrowserDOMWindow();
  ColdFoxReader.init();
  try {
    ChromeUtils.registerWindowActor("ColdFoxContext", {
      parent: { esModuleURI: "resource:///modules/ContextParent.sys.mjs" },
      child: { esModuleURI: "resource:///modules/ContextChild.sys.mjs", events: { contextmenu: {}, focusin: {}, click: { wantUntrusted: Services.env.exists("COLDFOX_AUTOTEST") }, input: { capture: true }, auxclick: { wantUntrusted: Services.env.exists("COLDFOX_AUTOTEST") } } },
      allFrames: true,
      remoteTypes: ["web", "file"], // "file": pages opened from disk have a right-click menu too
      safeForUntrustedWebProcess: true,
    });
  } catch (e) {
    // already registered by another window
  }
  ColdFoxContextHook.onOpenLink = (browser, data) => {
    windowOfPage(browser).newTab(data.url, !!data.foreground, { principal: data.principal });
  };
  ColdFoxContextHook.onMenu = (browser, data) => windowOfPage(browser).onPageMenu(browser, data);
  // A window opened by "Open link in new window". initChrome makes the window's own tabs
  // right after this function returns, so wait for them.
  let link = window.arguments?.[1];
  if (link) {
    setTimeout(() => showLinkedTab(link));
  }
}

// ---------- sounds (small synthesized sounds, no audio files) ----------
let audioCtx = null;
let uiReady = false;
const SOUNDS = {
  newtab: [[660, 0, 0.09], [990, 0.06, 0.12]],
  close: [[560, 0, 0.07], [380, 0.05, 0.1]],
  sleep: [[1568, 0, 0.14], [1175, 0.1, 0.18], [880, 0.2, 0.3]],
  wake: [[740, 0, 0.1], [1109, 0.08, 0.16]],
  bookmark: [[880, 0, 0.08], [1319, 0.07, 0.1], [1760, 0.14, 0.18]],
  tick: [[1250, 0, 0.04]],
  done: [[523, 0, 0.1], [659, 0.09, 0.1], [784, 0.18, 0.1], [1047, 0.27, 0.25]],
  menu: [[900, 0, 0.04]],
};

function sfx(name) {
  let level = Services.prefs.getStringPref("coldfox.sounds", "low");
  // Automated tests and benchmarks must stay silent.
  if (Services.env.exists("COLDFOX_AUTOTEST") || Services.env.exists("COLDFOX_BENCH")) {
    return;
  }
  if (level === "off" || !uiReady || !SOUNDS[name]) {
    return;
  }
  try {
    audioCtx ||= new AudioContext();
    let vol = level === "normal" ? 0.16 : 0.07;
    let t0 = audioCtx.currentTime;
    for (let [freq, at, len] of SOUNDS[name]) {
      let osc = audioCtx.createOscillator();
      let gain = audioCtx.createGain();
      osc.type = name === "sleep" || name === "bookmark" ? "triangle" : "sine";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t0 + at);
      gain.gain.exponentialRampToValueAtTime(vol, t0 + at + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + at + len + 0.05);
      osc.connect(gain).connect(audioCtx.destination);
      osc.start(t0 + at);
      osc.stop(t0 + at + len + 0.08);
    }
  } catch (e) {
    // no audio device: stay silent
  }
}


// ---------- extensions button ----------
const AMO_URL = "https://addons.mozilla.org/firefox/";

function openAmo() {
  newTab(AMO_URL);
}

async function extensionsMenu() {
  let items = [];
  try {
    for (let x of await ExtManager.list()) {
      items.push({ label: x.name, raw: true, hint: x.enabled ? x.mb + " MB" : "off", action: () => {
        Prefs.category = "extensions";
        Prefs.query = "";
        openSettings();
        Prefs.render?.();
      } });
    }
  } catch (e) {
    console.error(e);
  }
  if (!items.length) {
    items.push({ label: "No extensions yet", disabled: true, action() {} });
  }
  items.push({ sep: true },
    { label: "Add extensions", hint: "addons.mozilla.org", action: openAmo },
    { label: "Manage extensions", action: () => {
      Prefs.category = "extensions";
      Prefs.query = "";
      openSettings();
      Prefs.render();
    } });
  let r = $("ext-btn").getBoundingClientRect();
  showMenu(items, r.left - 140, r.bottom + 6);
}

window.addEventListener("DOMContentLoaded", () => $("ext-btn").addEventListener("click", extensionsMenu), { once: true });


// ---------- extension toolbar buttons and their popups ----------
// An extension page that runs in this process sends its load events up to the window,
// where they would look like the window's own and set everything up a second time.
function keepLoadEvents(browser) {
  for (let type of ["DOMContentLoaded", "load", "pageshow"]) {
    browser.addEventListener(type, e => e.stopPropagation());
  }
}

let extActionsSig = "";
let extPopup = null;

function renderExtActions() {
  let box = document.getElementById("ext-actions");
  if (!box) {
    return;
  }
  let list = [];
  for (let api of ExtBridge.actions.values()) {
    try {
      list.push({ api, d: api.describe(selected) });
    } catch (e) {
      console.error(e);
    }
  }
  let sig = JSON.stringify(list.map(x => x.d));
  if (sig === extActionsSig) {
    return;
  }
  extActionsSig = sig;
  let restore = globalThis.ColdFoxA11y?.keepFocus(box);
  box.replaceChildren(...list.map(({ api, d }) => {
    let name = d.title + (d.badge ? ", " + d.badge : "");
    let b = el("button", { type: "button", class: "extact", title: d.title, "aria-label": name, "data-ext": d.id, "data-key": d.id });
    b.disabled = !d.enabled;
    if (d.iconUrl) {
      b.append(el("img", { src: d.iconUrl, alt: "" }));
    } else {
      b.append(el("span", { class: "extletter", text: (d.name || "?")[0].toUpperCase() }));
    }
    if (d.badge) {
      let badge = el("span", { class: "extbadge", text: d.badge });
      badge.style.background = d.badgeBg;
      badge.style.color = d.badgeFg;
      b.append(badge);
    }
    b.addEventListener("click", () => clickExtAction(api, b));
    return b;
  }));
  restore?.();
}

function clickExtAction(api, anchor) {
  if (!selected) {
    return;
  }
  let wasOpen = extPopup && extPopup.id === api.extension.id;
  closeExtPopup();
  if (wasOpen) {
    return;
  }
  let url;
  try {
    url = api.click(selected, { button: 0, modifiers: [] });
  } catch (e) {
    console.error(e);
    return;
  }
  if (url) {
    openExtPopup(api.extension, url, anchor);
  }
}

function openActionPopupById(id) {
  let api = ExtBridge.actions.get(id);
  let anchor = document.querySelector('.extact[data-ext="' + id + '"]');
  if (api && anchor && selected) {
    let url = api.action.getPopupUrl(selected);
    if (url) {
      openExtPopup(api.extension, url, anchor);
    }
  }
}

function closeExtPopup() {
  if (!extPopup) {
    return;
  }
  let p = extPopup;
  extPopup = null;
  globalThis.ColdFoxA11y?.closing(p.panel);
  try {
    p.browser.remove();
  } catch (e) {}
  p.panel.remove();
}

async function openExtPopup(extension, url, anchor) {
  try {
    await openExtPopupInner(extension, url, anchor);
  } catch (e) {
    window.__popupErr = String(e) + " @ " + url;
    console.error("popup failed", e);
  }
}

async function openExtPopupInner(extension, url, anchor) {
  let panel = el("div", { id: "extpopup", role: "dialog", "aria-label": extension.name });
  let browser = document.createXULElement("browser");
  browser.setAttribute("type", "content");
  browser.setAttribute("disableglobalhistory", "true");
  browser.setAttribute("messagemanagergroup", "webext-browsers");
  browser.setAttribute("webextension-view-type", "popup");
  keepLoadEvents(browser);
  browser.setAttribute("transparent", "true");
  browser.setAttribute("forcemessagemanager", "true");
  browser.setAttribute("initialBrowsingContextGroupId", extension.policy.browsingContextGroupId);
  if (extension.remote) {
    browser.setAttribute("remote", "true");
    browser.setAttribute("remoteType", extension.remoteType);
    browser.setAttribute("maychangeremoteness", "true");
  }
  panel.append(browser);
  document.documentElement.append(panel);
  let r = anchor.getBoundingClientRect();
  panel.style.top = r.bottom + 6 + "px";
  panel.style.right = Math.max(8, window.innerWidth - r.right - 60) + "px";
  let state = { id: extension.id, panel, browser };
  extPopup = state;
  panel.hidden = false;
  if (extension.remote) {
    await new Promise(res => browser.addEventListener("XULFrameLoaderCreated", res, { once: true }));
  } else {
    browser.contentWindow;
    for (let i = 0; i < 20 && !browser.messageManager; i++) {
      await new Promise(res => setTimeout(res, 50));
    }
  }
  if (extPopup !== state || !browser.messageManager) {
    window.__popupErr = "aborted: current=" + (extPopup === state) + " mm=" + !!browser.messageManager + " remote=" + extension.remote;
    return;
  }
  ExtensionParent.apiManager.emit("extension-browser-inserted", browser);
  let mm = browser.messageManager;
  mm.addMessageListener("Extension:BrowserResized", {
    receiveMessage({ data }) {
      browser.style.width = Math.min(800, data.width) + "px";
      browser.style.height = Math.min(600, data.height) + "px";
    },
  });
  mm.loadFrameScript("chrome://extensions/content/ext-browser-content.js", false, true);
  mm.sendAsyncMessage("Extension:InitBrowser", {
    allowScriptsToClose: true,
    blockParser: false,
    fixedWidth: false,
    maxWidth: 800,
    maxHeight: 600,
    stylesheets: [],
  });
  window.__popupErr = "loading " + url + " remote=" + extension.remote + " ready=" + browser.isConnectedAndReady;
  // window.close() in the popup closes the popup, never anything of the window's
  browser.addEventListener("DOMWindowClose", e => {
    e.preventDefault();
    e.stopPropagation();
    closeExtPopup();
  });
  browser.fixupAndLoadURIString(url, { triggeringPrincipal: extension.principal });
  globalThis.ColdFoxA11y?.opened(panel, browser);
}

window.addEventListener("DOMContentLoaded", () => {
  const redraw = () => {
    extActionsSig = "";
    renderExtActions();
  };
  // ExtBridge outlives this window: a listener left there would keep the closed window in memory.
  ExtBridge.onActions(redraw);
  window.addEventListener("unload", () => ExtBridge.offActions(redraw), { once: true });
  renderExtActions();
}, { once: true });
window.addEventListener("mousedown", e => {
  if (extPopup && !e.target.closest?.("#extpopup, .extact")) {
    closeExtPopup();
  }
}, true);
window.addEventListener("keydown", e => {
  if (e.key === "Escape" && extPopup) {
    closeExtPopup();
  }
}, true);

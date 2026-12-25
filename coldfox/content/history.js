/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

// The history panel (Ctrl+H): search, visits by day, and deleting a page, a site or
// a stretch of time. Only as many rows are drawn as have been scrolled or walked to,
// so it stays quick however long the history is.

const HS_CHUNK = 100;
const HS_PAGE = 10; // rows Page Up and Page Down jump over
const HS_HOUR = 3600000;
const HS_DAY = 24 * HS_HOUR;

let hsList = []; // every visit that fits the search, newest first
let hsShown = 0; // how many of them have a row
let hsDay = ""; // the day the last row belongs to

// Midnight, `back` days before the day of `now`.
function hsMidnight(now, back = 0) {
  let d = new Date(now);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - back).getTime();
}

function hsDayName(time, now) {
  if (!time) {
    return "Date unknown";
  }
  let day = hsMidnight(time);
  if (day === hsMidnight(now)) {
    return "Today";
  }
  if (day === hsMidnight(now, 1)) {
    return "Yesterday";
  }
  let options = { weekday: "long", day: "numeric", month: "long" };
  if (new Date(time).getFullYear() !== new Date(now).getFullYear()) {
    options.year = "numeric";
  }
  return new Date(time).toLocaleDateString(ColdFoxL10n.locale, options);
}

const hsPlural = n => (n === 1 ? tr("1 page") : tr("{count} pages", { n, count: n.toLocaleString(ColdFoxL10n.locale) }));

// What "Delete..." offers. A visit with no date is only deleted with everything.
function hsRanges(now) {
  return [
    { label: "Last hour", from: now - HS_HOUR, said: "in the last hour" },
    { label: "Today", from: hsMidnight(now), said: "today" },
    { label: "Today and yesterday", from: hsMidnight(now, 1), said: "today and yesterday" },
    { label: "Last 7 days", from: now - 7 * HS_DAY, said: "in the last 7 days" },
    { label: "Last 4 weeks", from: now - 28 * HS_DAY, said: "in the last 4 weeks" },
  ];
}

// ---------- drawing ----------
function hsRow(entry) {
  let title = entry.title || entry.url;
  let time = entry.time ? new Date(entry.time).toLocaleTimeString(ColdFoxL10n.locale, { hour: "2-digit", minute: "2-digit" }) : "";
  let row = el("div", { class: "row", role: "listitem" },
    el("span", { class: "t", role: "link", tabindex: "-1", "data-press": "", "aria-description": time ? entry.url + ", " + time : entry.url, text: title }),
    el("span", { class: "u", text: entry.url }),
    el("span", { class: "when", "aria-hidden": "true", text: time }),
    el("button", { class: "x", type: "button", tabindex: "-1", title: "Delete from history", "aria-label": tr("Delete {title} from history", { title }), text: "\u00d7" }));
  row.entry = entry;
  return row;
}

// Draws the next rows under the ones already there.
function hsMore(count = HS_CHUNK) {
  let list = $("hist-list");
  list.querySelector(".hs-more")?.remove();
  let now = Date.now();
  let group = [...list.querySelectorAll(".hs-rows")].at(-1);
  for (let entry of hsList.slice(hsShown, hsShown + count)) {
    let day = hsDayName(entry.time, now);
    if (!group || day !== hsDay) {
      hsDay = day;
      let id = "hs-day-" + list.querySelectorAll(".hs-rows").length;
      group = el("div", { class: "hs-rows", role: "list", "aria-labelledby": id });
      list.append(el("h3", { class: "group", id, text: day }), group);
    }
    group.append(hsRow(entry));
    hsShown++;
  }
  if (hsShown < hsList.length) {
    let more = el("button", { class: "action hs-more", type: "button", text: "Show more" });
    list.append(more);
  }
}

// The rows that can be walked over.
function hsRows() {
  return [...$("hist-list").querySelectorAll(".row")];
}

// One row at a time can be reached with Tab; the arrows move it.
function hsCurrent(row) {
  for (let t of $("hist-list").querySelectorAll(".t")) {
    t.setAttribute("tabindex", "-1");
  }
  row?.querySelector(".t").setAttribute("tabindex", "0");
}

function hsFocus(row) {
  if (row) {
    hsCurrent(row);
    row.querySelector(".t").focus();
    row.scrollIntoView({ block: "nearest" });
  }
}

// Draws the list again from the store: at least `count` rows.
function renderHistory(count = HS_CHUNK) {
  let query = $("hist-search").value.trim();
  let list = $("hist-list");
  hsList = ColdFoxStore.findHistory(query);
  hsShown = 0;
  hsDay = "";
  list.replaceChildren();
  hsMore(Math.max(count, HS_CHUNK));
  if (!hsList.length) {
    list.append(el("p", { class: "empty", text: query ? "Nothing in your history fits." : "Nothing here yet." }));
  }
  hsCurrent(list.querySelector(".row"));
  $("hist-status").textContent = query ? (hsList.length ? tr("{pages} found", { pages: hsPlural(hsList.length) }) : "No pages found") : "";
}

// ---------- the panel ----------
function closeHistory() {
  let box = $("hist");
  if (!box.hidden) {
    globalThis.ColdFoxA11y?.closing(box);
    box.hidden = true;
    $("hist-list").replaceChildren();
    hsList = [];
  }
}

function toggleHistory() {
  leaveFullScreen();
  let box = $("hist");
  if (!box.hidden) {
    closeHistory();
    return;
  }
  globalThis.closeCards?.();
  $("bookmarks").hidden = true;
  $("tabsearch").hidden = true;
  $("suggest").hidden = true;
  box.hidden = false;
  $("hist-search").value = "";
  renderHistory();
  $("hist-list").scrollTop = 0;
  globalThis.ColdFoxA11y?.opened(box, $("hist-search"));
}

// Esc: first the search, then the panel.
function escapeHistory() {
  let search = $("hist-search");
  if (search.value) {
    search.value = "";
    renderHistory();
    search.focus();
  } else {
    closeHistory();
  }
}

// ---------- opening ----------
function hsOpen(entry) {
  if (selected) {
    wake(selected);
    load(selected, entry.url);
  }
  let focused = $("hist").contains(document.activeElement);
  $("hist").hidden = true;
  $("hist-list").replaceChildren();
  if (focused) {
    selected?.browser?.focus();
  }
}

// The panel stays open, so several pages can be picked.
function hsOpenInTab(entry, show = false) {
  if (show) {
    closeHistory();
  }
  newTab(entry.url, show);
  if (!show) {
    showToast("Opened in a new tab");
  }
}

// ---------- deleting ----------
// What else remembers deleted pages: the closed tabs, and the saved site icons.
function hsForget(removed, closedToo) {
  let urls = new Set(removed.map(h => h.url));
  ExtBridge.forgetClosedWhere(c => urls.has(c.url) || !!closedToo?.(c.url));
  const origin = url => /^https?:\/\/[^/?#]+/i.exec(url)?.[0].toLowerCase();
  let gone = new Set(removed.map(h => origin(h.url)));
  // an icon stays while the site is still in history or in the bookmarks
  for (let list of [ColdFoxStore.history, ColdFoxStore.bookmarks]) {
    for (let it of list) {
      if (!gone.size) {
        return;
      }
      gone.delete(origin(it.url));
    }
  }
  gone.delete(undefined);
  if (gone.size) {
    const { IconStore } = ChromeUtils.importESModule("resource:///modules/ColdFoxIconParent.sys.mjs");
    IconStore.remove(gone).catch(console.error);
  }
}

// Draws the list again where it was, with the focus on the row that took the place
// of the one it was on.
function hsRedraw(at, hadFocus) {
  let list = $("hist-list");
  let top = list.scrollTop;
  renderHistory(hsShown);
  list.scrollTop = top;
  let rows = hsRows();
  let row = rows[Math.max(0, Math.min(at, rows.length - 1))];
  hsCurrent(row);
  if (hadFocus) {
    if (row) {
      hsFocus(row);
    } else {
      $("hist-search").focus();
    }
  }
}

// The engine writes a history of its own too (it colours visited links by it). What is
// deleted here goes from that one as well, or the addresses would stay in the profile.
function hsEngine(remove) {
  try {
    const { PlacesUtils } = ChromeUtils.importESModule("resource://gre/modules/PlacesUtils.sys.mjs");
    remove(PlacesUtils.history).catch(console.error);
  } catch (e) {
    console.error(e);
  }
}

function hsRemove(match, row, closedToo) {
  let at = Math.max(0, hsRows().indexOf(row));
  let hadFocus = $("hist").contains(document.activeElement);
  let removed = ColdFoxStore.removeHistory(match);
  if (removed.length) {
    hsEngine(history => history.remove(removed.map(h => h.url)));
  }
  hsForget(removed, closedToo);
  hsRedraw(at, hadFocus);
  showToast(tr("Deleted {pages} from history", { pages: hsPlural(removed.length) }));
}

function hsDeleteEntry(row) {
  let url = row.entry.url;
  hsRemove(h => h.url === url, row);
}

function hsConfirm(text) {
  return Services.prompt.confirm(window, tr("Delete history"), text + " " + tr("This cannot be undone."));
}

function hsDeleteSite(row) {
  let site = ColdFoxStore.siteOf(row.entry.url);
  let on = url => ColdFoxStore.onSite(url, site);
  let count = ColdFoxStore.history.filter(h => on(h.url)).length;
  if (count > 1 && !hsConfirm(tr("Delete {pages} of {site} from history?", { pages: hsPlural(count), site }))) {
    return;
  }
  hsRemove(h => on(h.url), row, on);
  // also what only the engine knows of: redirects and downloads of the site
  hsEngine(history => history.removeByFilter({ host: "." + site }));
}

function hsDeleteRange(range) {
  let match = h => h.time >= range.from;
  let count = ColdFoxStore.history.filter(match).length;
  if (hsConfirm(tr("Delete {pages} visited {when}?", { pages: hsPlural(count), when: tr(range.said) }))) {
    hsRemove(match, null);
    hsEngine(history => history.removeVisitsByFilter({ beginDate: new Date(range.from) }));
  }
}

function hsDeleteAll() {
  if (!hsConfirm(tr("Delete all of your history? Cookies, downloads and bookmarks stay."))) {
    return;
  }
  ColdFoxStore.clearHistory();
  hsEngine(history => history.clear());
  ExtBridge.forgetClosed();
  const { IconStore } = ChromeUtils.importESModule("resource:///modules/ColdFoxIconParent.sys.mjs");
  IconStore.clear().catch(console.error);
  renderHistory();
  showToast("History deleted");
}

function hsRangeMenu() {
  let ranges = hsRanges(Date.now());
  let counts = ranges.map(() => 0);
  for (let h of ColdFoxStore.history) {
    ranges.forEach((range, i) => h.time >= range.from && counts[i]++);
  }
  let r = $("hist-delete").getBoundingClientRect();
  showMenu([
    ...ranges.map((range, i) => ({ label: range.label, hint: hsPlural(counts[i]), disabled: !counts[i], action: () => hsDeleteRange(range) })),
    { sep: true },
    { label: "All history", disabled: !ColdFoxStore.history.length, action: hsDeleteAll },
  ], r.right - 240, r.bottom + 6);
}

function hsRowMenu(row, e) {
  let entry = row.entry;
  let site = ColdFoxStore.siteOf(entry.url);
  // the menu key gives no pointer position
  let at = e.clientX || e.clientY ? { x: e.clientX, y: e.clientY } : { x: row.getBoundingClientRect().left + 40, y: row.getBoundingClientRect().bottom };
  showMenu([
    { label: "Open", hint: "Enter", action: () => hsOpen(entry) },
    { label: "Open in new tab", hint: "Ctrl+Enter", action: () => hsOpenInTab(entry) },
    { label: "Copy address", action: () => copyText(entry.url) },
    { sep: true },
    { label: "Delete from history", hint: "Delete", action: () => hsDeleteEntry(row) },
    ...(site ? [{ label: tr("Delete all from {site}", { site: site.length > 28 ? site.slice(0, 28) + "..." : site }), action: () => hsDeleteSite(row) }] : []),
  ], at.x, at.y);
}

// ---------- events ----------
function hsKey(e) {
  let row = e.target.closest?.(".row");
  if (!row || e.altKey) {
    return;
  }
  let rows = hsRows();
  let at = rows.indexOf(row);
  let to = { ArrowDown: at + 1, ArrowUp: at - 1, PageDown: at + HS_PAGE, PageUp: at - HS_PAGE, Home: 0, End: rows.length - 1 }[e.key];
  if (to !== undefined && !e.ctrlKey) {
    e.preventDefault();
    if (to < 0 && e.key === "ArrowUp") {
      $("hist-search").focus();
      return;
    }
    if (to >= rows.length - 1 && hsShown < hsList.length) {
      hsMore();
      rows = hsRows();
    }
    hsFocus(rows[Math.max(0, Math.min(to, rows.length - 1))]);
  } else if (e.key === "Delete" && !e.ctrlKey) {
    e.preventDefault();
    hsDeleteEntry(row);
  } else if (e.key === "Enter" && e.ctrlKey) {
    e.preventDefault();
    hsOpenInTab(row.entry, e.shiftKey);
  }
}

function initHistory() {
  let list = $("hist-list");
  let search = $("hist-search");
  search.addEventListener("input", () => {
    renderHistory();
    list.scrollTop = 0;
  });
  search.addEventListener("keydown", e => {
    let first = list.querySelector(".row");
    if (e.key === "ArrowDown") {
      e.preventDefault();
      hsFocus(first);
    } else if (e.key === "Enter" && first) {
      e.preventDefault();
      if (e.ctrlKey) {
        hsOpenInTab(first.entry, e.shiftKey);
      } else {
        hsOpen(first.entry);
      }
    }
  });
  list.addEventListener("keydown", hsKey);
  list.addEventListener("click", e => {
    if (e.target.closest(".hs-more")) {
      let next = hsShown;
      let hadFocus = list.contains(document.activeElement);
      hsMore();
      if (hadFocus) {
        hsFocus(hsRows()[next]);
      }
      return;
    }
    let row = e.target.closest(".row");
    if (!row) {
      return;
    }
    if (e.target.classList.contains("x")) {
      hsDeleteEntry(row);
    } else if (e.ctrlKey || e.metaKey) {
      hsOpenInTab(row.entry, e.shiftKey);
    } else {
      hsOpen(row.entry);
    }
  });
  // the middle button opens a tab, and must not start scrolling instead
  list.addEventListener("mousedown", e => {
    if (e.button === 1) {
      e.preventDefault();
    }
  });
  list.addEventListener("auxclick", e => {
    let row = e.button === 1 && e.target.closest(".row");
    if (row) {
      e.preventDefault();
      hsOpenInTab(row.entry, e.shiftKey);
    }
  });
  list.addEventListener("contextmenu", e => {
    let row = e.target.closest(".row");
    if (row) {
      e.preventDefault();
      hsCurrent(row);
      hsRowMenu(row, e);
    }
  });
  list.addEventListener("scroll", () => {
    // Tabbing to "Show more" scrolls to it: loading then would take it from under the keys.
    if (document.activeElement?.classList?.contains("hs-more")) {
      return;
    }
    if (hsShown < hsList.length && list.scrollTop + list.clientHeight >= list.scrollHeight - 200) {
      hsMore();
    }
  });
  $("hist-delete").addEventListener("click", e => {
    e.stopPropagation(); // or the same click reaches the document and closes the menu
    hsRangeMenu();
  });
  $("hist-close").addEventListener("click", closeHistory);
}

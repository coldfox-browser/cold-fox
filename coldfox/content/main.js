/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

dump("ColdFox: main.js loaded\n");
window.addEventListener("error", e => dump("ColdFox: window error: " + e.message + " @" + e.filename + ":" + e.lineno + "\n"));

// Cold Fox main window: our own tabs, address bar, tab sleeping and first-run
// setup, written on top of the Gecko toolkit's <browser> element only.

const { E10SUtils } = ChromeUtils.importESModule(
  "resource://gre/modules/E10SUtils.sys.mjs"
);

const { SearchService } = ChromeUtils.importESModule(
  "moz-src:///toolkit/components/search/SearchService.sys.mjs"
);

const { AdBlock } = ChromeUtils.importESModule("resource:///modules/AdBlock.sys.mjs");

const { SpellCheck, activeDictionaries, toggledLanguages } = ChromeUtils.importESModule("resource:///modules/SpellCheck.sys.mjs");

const { ExtManager } = ChromeUtils.importESModule("resource:///modules/ExtManager.sys.mjs");
const { ExtensionParent } = ChromeUtils.importESModule("resource://gre/modules/ExtensionParent.sys.mjs");
const { ExtBridge } = ChromeUtils.importESModule("resource:///modules/ExtBridge.sys.mjs");

const SETTINGS_URL = "coldfox://settings";
const NEWTAB_URL = "chrome://coldfox-newtab/content/newtab.html";
const PREF_SLEEP = "coldfox.sleep.minutes";
const PREF_SETUP_DONE = "coldfox.setup.done";
const SYSTEM_PRINCIPAL = Services.scriptSecurityManager.getSystemPrincipal();

const $ = id => document.getElementById(id);
const el = (tag, attrs = {}, ...kids) => {
  let e = document.createElement(tag);
  for (let [k, v] of Object.entries(attrs)) {
    if (k === "text") {
      e.textContent = v;
    } else {
      e.setAttribute(k, v);
    }
  }
  e.append(...kids);
  return e;
};

const tabs = [];
let selected = null;

// ---------- address handling ----------
async function searchUrl(query) {
  try {
    await SearchService.init();
    let engine = SearchService.defaultEngine;
    return engine.getSubmission(query).uri.spec;
  } catch (e) {
    return "https://duckduckgo.com/?q=" + encodeURIComponent(query);
  }
}

// Machines on your own network rarely have certificates, so localhost, bare IP addresses
// and a single name with a slash ("router/") get http. Domains may use any alphabet.
const LOCAL_ADDRESS = /^(localhost|((25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(25[0-5]|2[0-4]\d|1?\d?\d)|\[(?=[0-9a-f.]*:[0-9a-f.]*:)[0-9a-f:.]+\])(:\d+)?([/?#].*)?$/i;
const PLAIN_HOST = /^[\p{L}\p{N}-]+(:\d+)?\/$/u;
const DOMAIN = /^([\p{L}\p{M}\p{N}_-]+\.)+\p{L}[\p{L}\p{M}]+(:\d+)?([/?#].*)?$/u;

// Outside plain ASCII a name is only a domain when its ending is a real one: "ul.Długa" and
// "św.Jan" are abbreviations to search for, "żółw.pl" is a site.
function hasRealEnding(address) {
  let host = address.split(/[:/?#]/)[0];
  if (/^[\w.-]+$/.test(host)) {
    return true;
  }
  try {
    return !!Services.eTLD.getKnownPublicSuffixFromHost(host);
  } catch (e) {
    return false;
  }
}

async function resolveInput(text) {
  text = text.trim();
  if (!text) {
    return null;
  }
  // "blob:https://..." has no "//" after its own scheme. It never holds a space.
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text) || /^(about|data|file|view-source):/i.test(text) || /^blob:\S+$/i.test(text)) {
    return text;
  }
  if (!/\s/.test(text)) {
    if (LOCAL_ADDRESS.test(text) || PLAIN_HOST.test(text)) {
      return "http://" + text;
    }
    if (DOMAIN.test(text) && hasRealEnding(text)) {
      // With HTTPS-Only on the engine does the upgrade itself, so a site without https
      // gets the warning page with a way on, not a dead end.
      return (Services.prefs?.getBoolPref("dom.security.https_only_mode", false) ? "http://" : "https://") + text;
    }
  }
  return searchUrl(text);
}

// An address as it is shown and remembered: without the name and password part, which
// lets "https://bank.com@evil.example/" read as the bank.
function shownUrl(url) {
  if (!url?.includes("@")) {
    return url || "";
  }
  try {
    return Services.io.createExposableURI(Services.io.newURI(url)).spec;
  } catch (e) {
    return url;
  }
}

// ---------- tabs ----------
// The address of a tab's page. One that has not arrived yet still reads as about:blank,
// so the address that was asked for stands in for it.
function tabAddress(tab) {
  let spec = tab.browser?.currentURI?.spec;
  return spec && spec !== "about:blank" ? spec : tab.url;
}

function createBrowser(opts = {}) {
  let b = document.createXULElement("browser");
  if (opts.openWindowInfo) {
    b.openWindowInfo = opts.openWindowInfo;
  }
  if (opts.nextRemoteTabId) {
    b.setAttribute("nextRemoteTabId", opts.nextRemoteTabId);
  }
  b.setAttribute("type", "content");
  b.setAttribute("maychangeremoteness", "true");
  // a window opened by a page of this process (an extension's own) starts out here too,
  // or the engine could not hand it its opener
  if (opts.openWindowInfo?.isRemote !== false) {
    b.setAttribute("remote", "true");
    b.setAttribute("remoteType", E10SUtils.DEFAULT_REMOTE_TYPE);
  }
  b.setAttribute("messagemanagergroup", "browsers");
  b.setAttribute("nodefaultsrc", "true");
  b.setAttribute("autocompletepopup", "formpopup"); // see formpopup.js
  return b;
}

// A tab showing the start page has no page process at all: the start page is
// drawn by Cold Fox itself (see home.js). It gets a real browser on first use.
function ensureBrowser(tab, opts = {}) {
  if (tab.browser) {
    return;
  }
  tab.browser = createBrowser(opts);
  $("content").append(tab.browser);
  applyScheme(tab.browser);
  attachListeners(tab);
  tab.browser.hidden = tab !== selected;
}

// principal is who asked for the address. Our own UI (address bar, bookmarks) may open
// anything; an address coming from a page or an extension carries theirs, so the
// engine refuses what they could not open themselves.
function load(tab, url, principal = SYSTEM_PRINCIPAL) {
  // Settings is drawn by Cold Fox: no page can show that address
  if (url === SETTINGS_URL && principal === SYSTEM_PRINCIPAL && !tab.prefs) {
    openSettings();
    return;
  }
  tab.url = url;
  if (tab.crashed) {
    // asked for again, by Reload or with another address: from here on it is a sleeping tab
    tab.crashed = null;
    tab.node.toggleAttribute("crashed", false);
  }
  if (tab.sleeping) {
    wake(tab, principal);
    return;
  }
  if (tab.prefs && url === SETTINGS_URL) {
    updateHome();
    return;
  }
  // a tab that has just woken up
  if (tab.saved && resumeSaved(tab, url)) {
    updateHome();
    return;
  }
  if (tab.home) {
    if (url === NEWTAB_URL) {
      updateHome();
      return;
    }
    tab.home = false;
    tab.fromHome = true;
    ensureBrowser(tab);
  } else if (tab.prefs) {
    tab.prefs = false;
    ensureBrowser(tab);
  }
  if (tab.pending) {
    tab.pending = false;
    ensureBrowser(tab);
  }
  tab.browser.fixupAndLoadURIString(url, {
    triggeringPrincipal: principal,
  });
  updateHome();
}

let homeTab = null; // the tab whose start page is on screen

function updateHome() {
  let home = !!selected?.home;
  let prefs = !!selected?.prefs;
  let opened = prefs && $("prefs").hidden && $("prefs").firstChild;
  $("home").hidden = !home;
  $("prefs").hidden = !prefs;
  $("content").hidden = home || prefs;
  if (home || prefs) {
    globalThis.ColdFoxScreenshot?.close();
  }
  if (!home) {
    homeTab = null;
    Home.hide();
  } else if (homeTab !== selected) {
    // Building the page again would throw away what you typed, and background tabs
    // call this too, so only build it when it comes into view.
    homeTab = selected;
    Home.show();
  }
  if (prefs && !$("prefs").firstChild) {
    Prefs.open();
  } else if (opened) {
    Prefs.refresh(); // passwords, extensions and the like may have changed meanwhile
  }
}

// A change made in one window (or with the toolbar, on the start page, in the setup)
// shows in all of them at once.
function watchSettings() {
  let changed = new Set();
  const paint = () => {
    let names = [...changed];
    changed.clear();
    let has = pattern => names.some(n => pattern.test(n));
    if (has(/^coldfox\.(theme|layout|density|textsize|tracking|gpc|sidebar\.width|sidebar\.collapsed)$/)) {
      applySettings();
    }
    if (has(/^coldfox\.extsidebar\.width$/)) {
      globalThis.ColdFoxExtSidebar?.render();
    }
    if (has(/^coldfox\.home\.(clock|search|links|calendar|stats|weather|notes)$/) && homeTab) {
      Home.show(false);
    }
    if (has(/^coldfox\.home\.notestext$/)) {
      Home.syncNotes();
    }
    if (has(/^coldfox\.home\.place$/)) {
      Home.placeChanged();
    }
    if (has(/^coldfox\.zoom\.default$/)) {
      applyZoomEverywhere(true);
    }
    if (has(/^coldfox\.adblock$/)) {
      renderShield();
    }
    if (has(/^coldfox\.agent\.enabled$/) && !PRIVATE) {
      ColdFoxAgent.paintButton();
    }
    // these two change by themselves while you browse or type
    if (names.some(n => n !== "coldfox.stats.blocked" && n !== "coldfox.home.notestext")) {
      Prefs.sync();
    }
  };
  const observer = (subject, topic, name) => {
    if (!changed.size) {
      setTimeout(paint);
    }
    changed.add(name);
  };
  const engines = () => {
    Prefs.refresh();
    Home.paintEngine();
  };
  const branches = ["coldfox.", "dom.disable_open_during_load", "signon.rememberSignons"];
  branches.forEach(b => Services.prefs.addObserver(b, observer));
  Services.obs.addObserver(engines, "browser-search-engine-modified");
  window.addEventListener("activate", () => $("prefs").hidden || Prefs.refresh());
  window.addEventListener("unload", () => {
    branches.forEach(b => Services.prefs.removeObserver(b, observer));
    Services.obs.removeObserver(engines, "browser-search-engine-modified");
  });
}

// Settings open as a tab of their own, like in other browsers.
function openSettings() {
  let t = tabs.find(x => x.prefs);
  if (t) {
    selectTab(t);
    return t;
  }
  return newTab(SETTINGS_URL, true, { prefs: true });
}

function newTab(url = NEWTAB_URL, select = true, opts = {}) {
  url = url || "about:blank";
  let tab = {
    id: ExtBridge.newTabId(),
    list: tabs, // the window's tabs: ExtBridge passes on events of the host window only
    url,
    title: opts.lazy ? opts.title || url : "New tab",
    sleeping: false,
    // brought back from the last session: nothing loads until the tab is opened
    pending: !!opts.lazy && !opts.prefs,
    lastActive: Date.now(),
    home: url === NEWTAB_URL && !opts.noLoad && !opts.openWindowInfo,
    prefs: !!opts.prefs || url === SETTINGS_URL, // also a duplicated or restored one
    browser: null,
    node: null,
  };
  // The start page and Settings are drawn by Cold Fox itself. With no page behind them
  // they never fall asleep, which would turn Settings into a blank page.
  if (!tab.home && !tab.prefs && !tab.pending) {
    tab.browser = createBrowser(opts);
    $("content").append(tab.browser);
  applyScheme(tab.browser);
  }
  tab.node = el("div", { class: "tab", role: "tab", tabindex: "-1", "aria-selected": "false", "aria-label": tab.title },
    el("span", { class: "dot" }),
    el("span", { class: "title", text: tab.title }),
    el("button", { class: "close", type: "button", tabindex: "-1", title: "Close tab", "aria-label": "Close tab", text: "\u00d7" }));
  tab.node.addEventListener("keydown", e => tabKey(tab, e));
  tab.node.addEventListener("click", e => {
    if (e.target.classList.contains("close")) {
      closeTab(tab);
    } else {
      selectTab(tab);
    }
  });
  $("tabs").insertBefore(tab.node, $("new-tab"));
  tabs.push(tab);
  paintPin(tab); // its letter, for a tab opened into the folded list
  ExtBridge.emitTab("created", tab);
  if (select && uiReady) {
    sfx("newtab");
  }
  if (tab.browser) {
    attachListeners(tab);
    if (!opts.noLoad) {
      load(tab, url, opts.principal);
    }
  }
  if (select) {
    selectTab(tab);
  } else if (tab.browser) {
    tab.browser.hidden = true;
  }
  return tab;
}

function attachListeners(tab) {
  let browser = tab.browser;
  // The engine holds progress listeners weakly: without this reference the listener is
  // garbage collected and the address bar, history and star stop following the page.
  tab.listener = makeListener(tab);
  browser.addProgressListener(tab.listener,
    Ci.nsIWebProgress.NOTIFY_LOCATION | Ci.nsIWebProgress.NOTIFY_STATE_WINDOW);
  for (let ev of ["DOMUpdateBlockedPopups", "DOMUpdateBlockedRedirect"]) {
    browser.addEventListener(ev, () => {
      if (tab === selected && tab.browser === browser) {
        renderPopups();
      }
    });
  }
  browser.addEventListener("FullZoomChange", () => {
    if (tab === selected && tab.browser === browser) {
      renderZoom();
    }
  });
  browser.addEventListener("pagetitlechanged", () => {
    if (tab.browser === browser) {
      retitleVisit(shownUrl(browser.currentURI.spec), browser.contentTitle);
      ExtBridge.emitTab("updated", tab, { title: browser.contentTitle });
    }
  });
}

// A page's title arrives after its address, so the history entry written on the address
// change is given its title here. It stays the same visit: same time, same place.
let retitleSaved = 0;
function retitleVisit(url, title) {
  if (PRIVATE) {
    return; // a private page must not rename what the normal history holds
  }
  let visit = title && ColdFoxStore.history.find(h => h.url === url);
  if (!visit) {
    return;
  }
  title = ColdFoxStore.cutTitle(title);
  if (visit.title === title) {
    return;
  }
  visit.title = title;
  // Asking again restarts the store's save delay (1.5 s), so a title that keeps
  // ticking must not ask every time or nothing would ever be written.
  if (Date.now() - retitleSaved > 1500) {
    retitleSaved = Date.now();
    ColdFoxStore._save("history");
  }
}

function makeListener(tab) {
  return {
    QueryInterface: ChromeUtils.generateQI(["nsIWebProgressListener", "nsISupportsWeakReference"]),
    onLocationChange(webProgress, request, location, flags) {
      if (webProgress.isTopLevel && tab.browser) {
        // the screenshot panel would go on hiding the new page behind the old picture
        let shot = globalThis.ColdFoxScreenshot;
        if (shot?.browser === tab.browser && location.spec !== shot.url) {
          ColdFoxScreenshot.close();
        }
        tab.url = location.spec;
        ColdFoxSecurity.locationChanged(tab, location.spec);
        ExtBridge.emitTab("updated", tab, {
          url: location.spec,
          sameDocument: !!(flags & Ci.nsIWebProgressListener.LOCATION_CHANGE_SAME_DOCUMENT),
        });
        if (!(flags & Ci.nsIWebProgressListener.LOCATION_CHANGE_SAME_DOCUMENT)) {
          AdBlock.resetFor(tab.browser);
          if (tab === selected) {
            clearFindStatus(); // the count was about the page that left
          }
        }
        if (!PRIVATE && !(flags & Ci.nsIWebProgressListener.LOCATION_CHANGE_ERROR_PAGE)) {
          ColdFoxStore.recordVisit(shownUrl(location.spec), tab.browser.contentTitle);
        }
        if (!(flags & Ci.nsIWebProgressListener.LOCATION_CHANGE_SAME_DOCUMENT)) {
          applyZoom(tab);
        }
        refresh();
        renderStar();
      }
    },
    onStateChange(webProgress, request, state, status) {
      if (webProgress.isTopLevel && (state & Ci.nsIWebProgressListener.STATE_IS_WINDOW)) {
        if (state & Ci.nsIWebProgressListener.STATE_START) {
          tab.loading = true;
          ExtBridge.emitTab("updated", tab, { status: "loading" });
        } else if (state & Ci.nsIWebProgressListener.STATE_STOP) {
          tab.loading = false;
          if (Components.isSuccessCode(status) && !webProgress.isLoadingDocument) {
            let browser = tab.browser;
            let asked = request instanceof Ci.nsIChannel ? request.originalURI.spec : "";
            // a page without a title must not go on showing the last page's one
            let address = browser.currentURI.spec;
            if (!browser.contentTitle && address !== "about:blank") {
              tab.title = shownUrl(ColdFoxReader.pageUrl(address));
            }
            // not from inside the notification: the tab may be closed
            setTimeout(() => dropUnshownLoad(tab, browser, asked));
          }
          ColdFoxSecurity.render();
          // A tab in the background that finished loading may go to sleep right away.
          if (tab !== selected) {
            scheduleSweep();
          }
          ExtBridge.emitTab("updated", tab, { status: "complete" });
        }
      }
    },
    onProgressChange() {},
    onStatusChange() {},
    onSecurityChange() {},
    onContentBlockingEvent() {},
  };
}

// A download or an empty answer ends a load without a new page, so the address that was
// asked for must not stay on the tab. A tab that never had a page of its own goes back to
// the start page, or closes if it was opened only for that address.
function dropUnshownLoad(tab, browser, asked) {
  let wanted = "";
  try {
    wanted = Services.io.newURI(tab.url).spec;
  } catch (e) {
    return;
  }
  if (!tabs.includes(tab) || tab.browser !== browser || asked !== wanted || browser.webProgress?.isLoadingDocument) {
    return;
  }
  let shown = browser.currentURI.spec;
  if (shown === wanted) {
    return;
  }
  if (shown !== "about:blank" || browser.canGoBack) {
    tab.url = shown;
    refresh();
  } else if (tab.fromHome) {
    showStartPage(tab);
  } else {
    closeTab(tab, true);
  }
}

// Gives up the tab's page and draws the start page in its place.
function showStartPage(tab) {
  tab.browser.remove();
  Object.assign(tab, { browser: null, home: true, loading: false, url: NEWTAB_URL, title: "New tab" });
  updateHome();
  refresh();
}

function goBack(tab) {
  if (ColdFoxSecurity.covers(tab)) {
    ColdFoxSecurity.back(tab);
  } else {
    tab?.browser?.goBack();
  }
}

function selectTab(tab) {
  if (tab.sleeping) {
    wake(tab);
  }
  if (tab.pending) {
    load(tab, tab.url);
  }
  let previous = selected;
  selected = tab;
  tab.lastActive = Date.now();
  if (previous && previous !== tab) {
    previous.lastActive = Date.now(); // idle time counts from when you leave a tab
  }
  if (previous !== tab) {
    closeTabSearch(false); // Ctrl+Tab or a page opening a tab: the list is out of date
    globalThis.ColdFoxScreenshot?.close(); // it is a picture of the other tab
    $("urlbar").blur(); // text being typed there belonged to the other tab
    $("formpopup").hidePopup(); // and so did the list under a field
    resetFind(previous, tab);
    ExtBridge.emitTab("activated", tab, { previous });
  }
  for (let t of tabs) {
    let on = t === tab;
    t.node.toggleAttribute("selected", on);
    t.node.setAttribute("aria-selected", String(on));
    t.node.tabIndex = on ? 0 : -1;
    if (t.browser) {
      t.browser.hidden = !on;
      t.browser.docShellIsActive = on || !!window.ColdFoxPip?.keeps(t.browser);
    }
  }
  updateHome();
  ColdFoxDialogs.sync();
  window.ColdFoxPrint?.sync();
  refresh();
}

// A page with unsaved work may ask to stay (beforeunload). Cold Fox ships without the
// engine's own "leave page?" box, so the question is asked here, one tab at a time.
let closeQuestions = Promise.resolve();
function askThenClose(tab) {
  if (tab.closeAsked) {
    return;
  }
  tab.closeAsked = true;
  closeQuestions = closeQuestions.then(async () => {
    let browser = tab.browser;
    let permit = true;
    try {
      if (browser) {
        // runs the page's handlers; false when one of them wants the user asked
        ({ permitUnload: permit } = await browser.asyncPermitUnload("dontUnload"));
      }
    } catch (e) {
      console.error(e); // the page cannot be asked: close it
    }
    tab.closeAsked = false;
    // the tab may be gone, or showing something else, by the time the page answers
    // A page whose process has died meanwhile has nothing left to lose.
    if (!tabs.includes(tab) || (tab.browser !== browser && !tab.crashed)) {
      return;
    }
    if (!permit && !tab.crashed) {
      selectTab(tab); // so the question is about the page on screen
      const P = Services.prompt;
      permit = P.confirmEx(window, tr("Leave this page?"), tr("Changes you made may not be saved."),
        P.BUTTON_POS_0 * P.BUTTON_TITLE_IS_STRING + P.BUTTON_POS_1 * P.BUTTON_TITLE_IS_STRING,
        tr("Leave page"), tr("Stay"), null, null, {}) === 0;
    }
    if ((permit || tab.crashed) && tabs.includes(tab)) {
      closeTab(tab, true);
    }
  }).catch(console.error);
}

function closeTab(tab, asked) {
  if (!tabs.includes(tab)) {
    return;
  }
  closeMenu(); // its entries may be about this tab
  // a page stuck in a script cannot answer "may I close?" until the script is stopped
  ColdFoxHang.closing(tab);
  if (!asked && tab.browser?.hasBeforeUnload) {
    askThenClose(tab);
    return;
  }
  let i = tabs.indexOf(tab);
  let focused = tab.node.contains(document.activeElement);
  rememberClosed(tab);
  tabs.splice(i, 1);
  if (tab.pinned) {
    savePinned();
  }
  ExtBridge.emitTab("removed", tab);
  tab.browser?.remove();
  sfx("close");
  tab.node.classList.add("closing");
  tab.node.removeAttribute("tabindex");
  tab.node.setAttribute("aria-hidden", "true");
  setTimeout(() => tab.node.remove(), 170);
  if (!tabs.length) {
    // Closing the last tab never quits: you get the start page back.
    newTab(NEWTAB_URL, true);
    return;
  }
  if (selected === tab) {
    selectTab(tabs[Math.min(i, tabs.length - 1)]);
  }
  // closed from the tab strip with the keyboard: stay there
  if (focused && globalThis.ColdFoxA11y?.byKeyboard) {
    tabs[Math.min(i, tabs.length - 1)].node.focus();
  }
}

function sleep(tab) {
  // a tab showing a refused certificate has no page to come back to after sleeping,
  // and a sleeping tab would drop an open page dialog or permission question
  if (tab.sleeping || !tab.browser || tab.pinned || hasQuestion(tab.browser) || (tab.tlsError && tab.tlsError.url === tab.url)) {
    return;
  }
  ColdFoxHang.closing(tab);
  tab.saved = saveForWake(tab);
  tab.title = tab.browser.contentTitle || tab.title;
  tab.url = tabAddress(tab);
  tab.browser.remove();
  tab.browser = null;
  tab.sleeping = true;
  tab.node.toggleAttribute("sleeping", true);
  sfx("sleep");
  tab.node.classList.add("frosting");
  setTimeout(() => tab.node.classList.remove("frosting"), 900);
  refresh();
}

function wake(tab, principal) {
  // a crashed tab waits to be asked: load() clears the mark first
  if (!tab.sleeping || tab.crashed) {
    return;
  }
  tab.browser = createBrowser();
  $("content").append(tab.browser);
  applyScheme(tab.browser);
  attachListeners(tab);
  tab.browser.hidden = tab !== selected;
  if (tab === selected) {
    tab.browser.docShellIsActive = true; // no selectTab follows
  }
  tab.sleeping = false;
  tab.node.toggleAttribute("sleeping", false);
  sfx("wake");
  tab.node.classList.add("thawing");
  setTimeout(() => tab.node.classList.remove("thawing"), 700);
  load(tab, tab.url, principal);
}

// What the address bar shows for the selected tab when you are not typing in it.
function pageAddress() {
  return selected.url?.startsWith("chrome://coldfox-newtab") || selected.prefs ? "" : shownUrl(ColdFoxReader.pageUrl(selected.url) || "");
}

function refresh() {
  // Drops permission requests of pages that are gone, even while hidden.
  ColdFoxPermissionBar.update();
  // Nothing to repaint while the window is minimized or hidden.
  if (document.hidden) {
    return;
  }
  renderExtActions();
  globalThis.ColdFoxExtSidebar?.render(); // a tab may have a page of its own there
  renderPopups();
  // The agent's button shows in every normal window, whichever one it was switched on in.
  if (!PRIVATE) {
    ColdFoxAgent.paintButton();
  }
  for (let t of tabs) {
    paintAudio(t);
    if (t.prefs) {
      t.title = "Settings";
    } else if (t.home) {
      t.title = "New tab";
    } else if (t.browser) {
      t.title = ColdFoxSecurity.problem(t)?.title || t.browser.contentTitle || t.title;
    }
    let label = (t.home || t.prefs || t.title === "New tab" ? tr(t.title) : t.title) || t.url;
    if (t.shownTitle !== label) {
      t.shownTitle = label;
      t.node.querySelector(".title").textContent = label;
    }
    paintPin(t);
    paintTabLabel(t);
  }
  if (!selected) {
    return;
  }
  let b = selected.browser;
  if (document.activeElement !== $("urlbar")) {
    $("urlbar").value = pageAddress();
  }
  // A page on its way to another process (leaving about:config, say) has no history to ask.
  let page = b?.webNavigation === null ? null : b;
  $("back").disabled = !(page?.canGoBack || ColdFoxSecurity.covers(selected));
  $("forward").disabled = !page?.canGoForward;
  $("sleep-now").disabled = !!selected.pinned;
  renderStar();
  renderZoom();
  ColdFoxReader.render();
  ColdFoxCrash.render();
  ColdFoxHang.render();
  renderShield();
  ColdFoxSecurity.render();
  let winTitle = (selected.home || selected.prefs || selected.title === "New tab" ? tr(selected.title) : selected.title || "Cold Fox") + " \u2013 Cold Fox" + (PRIVATE ? tr(" (Private)") : "");
  if (document.title !== winTitle) {
    document.title = winTitle;
  }
}

// Sleeping: tabs idle for the chosen time fall asleep, and at most "maxAwake"
// tabs stay awake at once (the least recently used go first).
let lastMinimize = 0;
function releaseMemory() {
  let now = Date.now();
  if (now - lastMinimize > 30000) {
    lastMinimize = now;
    // Give freed memory back to Windows (GC + heap trim in every process).
    Services.obs.notifyObservers(null, "memory-pressure", "heap-minimize");
  }
}

// The page waits for the person: a dialog of its own, a permission it asked for,
// or the print panel over it.
function hasQuestion(browser) {
  return ColdFoxDialogs.has(browser) || ColdFoxPermissionBar.asks(browser) || !!window.ColdFoxPrint?.has(browser);
}

// A tab that is playing a video or sound (YouTube, music, a call) must never fall asleep.
function isMediaPlaying(tab) {
  // Neither may one whose page is waiting for an answer: sleeping would drop the question.
  // Nor one whose video is in picture in picture, paused or not.
  if (hasQuestion(tab.browser) || window.ColdFoxPip?.keeps(tab.browser)) {
    return true;
  }
  try {
    // a muted page reports that it is not playing: a muted tab stays awake too
    return !!(tab.muted || tab.browser?.browsingContext?.mediaController?.isPlaying);
  } catch (e) {
    return false;
  }
}

// A page still on its way is left alone, so a link opened in the background gets to load.
function isLoading(tab) {
  return !!tab.browser?.browsingContext?.webProgress?.isLoadingDocument;
}

let sweepTimer = null;
function scheduleSweep() {
  if (!sweepTimer) {
    sweepTimer = setTimeout(() => {
      sweepTimer = null;
      sleepSweep();
    }, 3000);
  }
}

let sweeping = null;
function sleepSweep() {
  // One sweep at a time: it waits for pages to answer.
  return (sweeping ||= runSleepSweep().finally(() => (sweeping = null)));
}

async function runSleepSweep() {
  let minutes = Services.prefs.getIntPref(PREF_SLEEP, 3);
  let maxAwake = Services.prefs.getIntPref("coldfox.sleep.maxAwake", 3);
  let slept = false;
  let canSleep = t => t !== selected && !t.sleeping && t.browser && !isMediaPlaying(t) && !isLoading(t) && !ColdFoxPermissions.isCapturing(t.browser);
  if (minutes > 0) {
    let limit = Date.now() - minutes * 60000;
    for (let t of tabs) {
      if (canSleep(t) && t.lastActive < limit && (await sleepUnlessEdited(t, canSleep))) {
        slept = true;
      }
    }
  }
  if (maxAwake > 0) {
    // those with a page: the start page, Settings and tabs not opened yet use no process
    let awake = tabs.filter(t => t.browser);
    let extra = awake.length - maxAwake;
    for (let t of awake.sort((a, b) => !!b.pinned - !!a.pinned || a.lastActive - b.lastActive)) {
      if (t.pinned) {
        extra--; // never sleeps, and takes none of the awake places
        continue;
      }
      if (extra <= 0) {
        break;
      }
      if (canSleep(t) && (await sleepUnlessEdited(t, canSleep))) {
        slept = true;
        extra--;
      }
    }
  }
  if (slept) {
    setTimeout(releaseMemory, 4000);
  }
}

// ---------- what a sleeping tab keeps ----------
const { SessionHistory } = ChromeUtils.importESModule(
  "resource://gre/modules/sessionstore/SessionHistory.sys.mjs"
);

// Asks every frame of the page what it would lose by sleeping. null: it did not answer.
async function pageState(tab) {
  let frames = tab.browser?.browsingContext?.getAllBrowsingContextsInSubtree() || [];
  let answers = Promise.all(frames.map(async bc => {
    try {
      return await bc.currentWindowGlobal?.getActor("ColdFoxContext").sendQuery("state");
    } catch (e) {
      return null; // no actor in this kind of page, or the frame is gone
    }
  }));
  let states = await Promise.race([answers, new Promise(r => setTimeout(r, 2000, null))]);
  return states && { edited: states.some(s => s?.edited), scroll: states[0]?.scroll };
}

// Automatic sleeping never throws away what was typed into a page.
async function sleepUnlessEdited(tab, canSleep) {
  let since = tab.lastActive;
  let page = await pageState(tab);
  // The page took a moment to answer: the tab may have been used or closed meanwhile.
  if (!page || page.edited || tab.lastActive !== since || !tabs.includes(tab) || !canSleep(tab)) {
    return false;
  }
  tab.pageScroll = page.scroll;
  sleep(tab);
  return tab.sleeping;
}

// next is the tab to show instead when the one going to sleep is on screen.
async function sleepByHand(tab, next) {
  if (tab.sleeping || !tab.browser) {
    return;
  }
  let page = await pageState(tab);
  if (page?.edited) {
    showToast("Kept awake: this page has unsaved typing");
  } else if (tabs.includes(tab)) {
    if (tab === selected) {
      // the neighbour may have been closed while the page was answering
      let to = tabs.includes(next) ? next : tabs.find(t => t !== tab);
      if (to) {
        selectTab(to);
      }
    }
    if (tab !== selected) {
      tab.pageScroll = page?.scroll;
      sleep(tab);
    }
  }
}

function saveForWake(tab) {
  let browser = tab.browser;
  let url = browser.currentURI?.spec;
  let saved = { url, zoom: browser.fullZoom, scroll: tab.pageScroll, history: null };
  tab.pageScroll = null;
  try {
    let history = browser.browsingContext.sessionHistory;
    saved.history = SessionHistory.collectFromParent(url, false, history);
  } catch (e) {
    console.error(e);
  }
  return saved;
}

// Gives a woken tab its zoom, back/forward list and scroll position again. True when
// that also loads the page; false when the caller still has to load the address.
function resumeSaved(tab, url) {
  let saved = tab.saved;
  let browser = tab.browser;
  if (!browser) {
    return false;
  }
  tab.saved = null;
  browser.fullZoom = saved.zoom;
  if (!saved.history?.entries.length) {
    return false;
  }
  let history = browser.browsingContext.sessionHistory;
  try {
    SessionHistory.restoreFromParent(history, saved.history);
  } catch (e) {
    console.error(e);
    return false;
  }
  if (url !== saved.url) {
    return false;
  }
  if (saved.scroll) {
    scrollWhenLoaded(tab, saved.scroll);
  }
  history.reloadCurrentEntry();
  return true;
}

function scrollWhenLoaded(tab, scroll) {
  let browser = tab.browser;
  // Kept on the tab: the engine holds progress listeners only weakly.
  tab.scrollListener = {
    QueryInterface: ChromeUtils.generateQI(["nsIWebProgressListener", "nsISupportsWeakReference"]),
    onStateChange(webProgress, request, state) {
      let done = Ci.nsIWebProgressListener.STATE_STOP | Ci.nsIWebProgressListener.STATE_IS_WINDOW;
      // closing the tab or putting it to sleep stops the load too: the listener goes with it
      if (webProgress.isTopLevel && (state & done) === done && browser.webProgress) {
        browser.removeProgressListener(this);
        try {
          browser.browsingContext.currentWindowGlobal.getActor("ColdFoxContext").sendAsyncMessage("scroll", scroll);
        } catch (e) {
          // no actor in this kind of page
        }
      }
    },
  };
  browser.addProgressListener(tab.scrollListener, Ci.nsIWebProgress.NOTIFY_STATE_WINDOW);
}

// ---------- window buttons (own title bar) ----------
function initTitlebar() {
  const paint = () => {
    let max = window.windowState === window.STATE_MAXIMIZED;
    document.documentElement.toggleAttribute("maximized", max);
    $("win-max").textContent = max ? "\uE923" : "\uE922";
    $("win-max").title = max ? "Restore" : "Maximize";
  };
  $("win-min").addEventListener("click", () => window.minimize());
  $("win-max").addEventListener("click", () => {
    if (window.windowState === window.STATE_MAXIMIZED) {
      window.restore();
    } else {
      window.maximize();
    }
  });
  $("win-close").addEventListener("click", () => ColdFoxDownloads.closeWindow().catch(console.error));
  window.addEventListener("sizemodechange", paint);
  paint();
}

// ---------- links from other programs ----------
// ColdFoxGlue puts them in window.coldfoxLinks and sends a message. A window that is still
// opening is not listening yet, so it picks them up itself once its tabs are there, along
// with those that arrived before the window could be found (ExtBridge.opening).
let chromeReady = false;
const takeLinks = () => {
  let kind = PRIVATE ? "private" : "normal";
  let waiting = ExtBridge.opening[kind]?.links || [];
  delete ExtBridge.opening[kind];
  return [...waiting, ...(window.coldfoxLinks?.splice(0) || [])];
};
window.addEventListener("message", e => {
  if (e.data?.coldfoxOpenUrls && chromeReady) {
    takeLinks().forEach(u => newTab(u));
  }
});

// ---------- chrome wiring ----------
function initChrome(urls) {
  ExtBridge.host = {
    window,
    tabs,
    getSelected: () => selected,
    newTab: (url, select, principal) => newTab(url, select, { principal }),
    closeTab,
    selectTab,
    load,
    openActionPopup: id => openActionPopupById(id),
    extSidebar: globalThis.ColdFoxExtSidebar,
    refreshMenu: () => ColdFoxExt.refresh(),
    openExtensionSettings: () => {
      Prefs.category = "extensions";
      Prefs.query = "";
      openSettings();
      Prefs.render?.();
    },
  };
  initTitlebar();
  initUI();
  watchSettings();
  initTabSearch();
  initHistory();
  ColdFoxAgent.init();
  ColdFoxDownloads.init().catch(console.error);
  ColdFoxPasswords.init();
  ColdFoxPermissionBar.init();
  $("new-tab").addEventListener("click", () => {
    newTab();
    $("urlbar").focus();
  });
  $("back").addEventListener("click", () => goBack(selected));
  $("forward").addEventListener("click", () => selected?.browser?.goForward());
  $("reload").addEventListener("click", () => reloadSelected());
  $("sleep-now").addEventListener("click", () => {
    let next = tabs.find(t => t !== selected);
    if (selected && next) {
      sleepByHand(selected, next);
    }
  });
  $("urlbar").addEventListener("keydown", async e => {
    if (e.key === "Enter") {
      let row = !$("suggest").hidden && [...$("suggest").children].find(r => r.hasAttribute("selected"));
      $("suggest").hidden = true;
      // Alt+Enter asks for a new tab, so it opens the address even when a tab has it.
      if (row?.suggestion?.tab && !e.altKey) {
        openSuggestion(row.suggestion);
        return;
      }
      let text = $("urlbar").value;
      if (e.ctrlKey && /^[\w-]+$/.test(text.trim())) {
        text = "www." + text.trim() + ".com";
      }
      let url = await resolveInput(text);
      if (url && e.altKey) {
        newTab(url);
      } else if (url && selected) {
        wake(selected);
        load(selected, url);
        selected.browser?.focus(); // Settings has no page behind it
      }
    } else if (e.key === "Escape") {
      $("suggest").hidden = true;
      $("urlbar").value = pageAddress();
      $("urlbar").select();
    } else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && !$("suggest").hidden &&
        !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
      e.preventDefault();
      moveSuggestion(e.key === "ArrowDown" ? 1 : -1);
    }
  });
  $("urlbar").addEventListener("focus", () => $("urlbar").select());
  $("shield").addEventListener("click", () => {
    setSetting("adblock", !AdBlock.enabled);
    renderShield();
  });
  window.coldfoxAdBlocked = browser => {
    if (selected?.browser === browser) {
      renderShield();
      $("shield").classList.remove("bump");
      void $("shield").offsetWidth;
      $("shield").classList.add("bump");
    }
  };
  $("star").addEventListener("click", () => {
    let url = selected && ColdFoxReader.pageUrl(selected.url);
    if (selected && canBookmark(url)) {
      ColdFoxStore.toggleBookmark(selected.title, url);
      renderStar();
      renderBookmarks();
    }
  });
  $("bookmarks-btn").addEventListener("click", toggleBookmarksPanel);
  $("settings-btn").addEventListener("click", () => openSettings());
  $("urlbar").addEventListener("input", showSuggestions);
  $("urlbar").addEventListener("blur", () => {
    $("suggest").hidden = true;
    $("suggest").replaceChildren(); // rows for open tabs would keep a closed window in memory
  });
  setInterval(refresh, 1000);
  document.addEventListener("visibilitychange", () => refresh());
  setInterval(saveSession, 5000);
  keepSessionOnClose();
  setInterval(sleepSweep, 10000);
  if (PRIVATE) {
    keepPrivateSession(); // before any tab of this window can close
  } else {
    followActiveWindow(ExtBridge.host); // extensions and the agent stay out of private windows
  }
  // Saved tabs come as { url, title, active } and wait to be opened before they load;
  // addresses (a link, the home page) come as text and load at once.
  let saved = urls.filter(u => typeof u !== "string");
  let links = [...urls.filter(u => typeof u === "string"), ...takeLinks()];
  chromeReady = true;
  // The engine's extension code starts background pages (after a restart) and wakes
  // suspended ones only once the application has said its windows are up.
  setTimeout(() => {
    Services.obs.notifyObservers(window, "browser-delayed-startup-finished");
    Services.obs.notifyObservers(null, "extensions-late-startup");
  });
  let restored = saved.map(t => newTab(t.url, false, { lazy: true, title: t.title, prefs: t.url === SETTINGS_URL }));
  links.forEach((u, i) => newTab(u, i === links.length - 1));
  if (!saved.length && !links.length) {
    newTab();
  } else if (!links.length) {
    selectTab(restored[saved.findIndex(t => t.active)] || restored.at(-1));
  }
}

// Extensions and the AI agent work on the window you used last, and move to another one
// when it closes.
function followActiveWindow(host) {
  window.coldfoxTakeOver = () => {
    ExtBridge.host = host;
    if (ColdFoxAgent.server.running) {
      ColdFoxAgent.server.host = ColdFoxAgent.host();
      ColdFoxAgent.server.onUse = () => ColdFoxAgent.paintButton();
    }
  };
  window.addEventListener("activate", window.coldfoxTakeOver);
  window.addEventListener("unload", () => {
    if (ExtBridge.host === host) {
      let other = [...Services.wm.getEnumerator("coldfox:main")].find(w => w !== window && w.coldfoxTakeOver);
      if (other) {
        other.coldfoxTakeOver();
        return;
      }
      // No normal window is left (a private one may still be open): neither extensions nor
      // the agent are left holding the tabs of a closed one. The next window starts them again.
      ExtBridge.host = null;
      if (ColdFoxAgent.enabled) {
        ColdFoxAgent.server.stop();
      }
    }
  });
}

// ---------- bookmarks, history, suggestions ----------
// The bookmarks panel itself is in bookmarks.js.
function renderShield() {
  let n = selected?.browser ? AdBlock.countFor(selected.browser) : 0;
  let cnt = n ? String(n) : "";
  if ($("shield-count").textContent !== cnt) {
    $("shield-count").textContent = cnt;
  }
  $("shield").toggleAttribute("off", !AdBlock.enabled);
  $("shield").title = AdBlock.enabled ? (n === 1 ? tr("1 ad or tracker blocked on this page") : tr("{n} ads and trackers blocked on this page", { n })) : tr("Ad blocking is off");
}

// The browser's own pages cannot be bookmarked. One saved earlier can still be removed.
function canBookmark(url) {
  return !/^(chrome|coldfox|about|resource):/.test(url) || ColdFoxStore.isBookmarked(url);
}

function renderStar() {
  let on = selected && ColdFoxStore.isBookmarked(ColdFoxReader.pageUrl(selected.url));
  let glyph = on ? "\u2605" : "\u2606";
  if ($("star").textContent !== glyph) {
    $("star").textContent = glyph;
  }
  $("star").toggleAttribute("on", !!on);
}

function showSuggestions() {
  let box = $("suggest");
  // open tabs of every window of this kind, without the one on screen
  let open = openTabs().filter(e => e.url && !(e.win === window && e.tab === selected));
  let items = ColdFoxStore.search($("urlbar").value, 6, open);
  if (!items.length) {
    box.hidden = true;
    box.replaceChildren();
    return;
  }
  $("urlbar").removeAttribute("aria-activedescendant");
  box.replaceChildren(...items.map((it, i) => {
    let name = it.title + ", " + it.url + (it.kind === "bookmark" ? tr(", bookmark") : it.kind === "tab" ? tr(", switch to tab") : "");
    let row = el("div", { class: "row", id: "suggestion-" + i, role: "option", "aria-selected": "false", "aria-label": name, "data-url": it.url },
      el("span", { class: "k", "aria-hidden": "true", text: it.kind === "tab" ? "\u29c9" : it.kind === "bookmark" ? "\u2605" : "\u25f7" }),
      el("span", { class: "t", text: it.title }),
      el("span", { class: "u", text: it.url }));
    if (it.tab) {
      row.append(el("span", { class: "act", text: "Switch to tab" }));
    }
    row.suggestion = it;
    row.addEventListener("mousedown", e => {
      e.preventDefault();
      box.hidden = true;
      openSuggestion(it);
    });
    return row;
  }));
  box.dataset.typed = $("urlbar").value;
  box.hidden = false;
}

function openSuggestion(it) {
  if (it.tab) {
    // what was typed here belongs to nothing once you are elsewhere
    $("urlbar").value = pageAddress();
    $("urlbar").blur();
    if (switchToTab(it.tab)) {
      return;
    }
  }
  if (selected) {
    wake(selected);
    load(selected, it.url);
    selected.browser?.focus();
  }
}

// Up and Down walk the suggestions. One step past either end brings back what you typed.
function moveSuggestion(step) {
  let box = $("suggest");
  let rows = [...box.children];
  let i = rows.findIndex(r => r.hasAttribute("selected"));
  rows[i]?.removeAttribute("selected");
  rows[i]?.setAttribute("aria-selected", "false");
  let n = rows.length + 1; // the extra place is your own text
  i = ((i + 1 + step + n) % n) - 1;
  rows[i]?.setAttribute("selected", "");
  rows[i]?.setAttribute("aria-selected", "true");
  if (rows[i]) {
    $("urlbar").setAttribute("aria-activedescendant", rows[i].id);
  } else {
    $("urlbar").removeAttribute("aria-activedescendant");
  }
  $("urlbar").value = rows[i]?.dataset.url ?? box.dataset.typed;
}

// ---------- session (restore tabs) ----------
// session.json holds every open window: { windows: [[{ url, title, active }]] }.

// This window's part of it. The other windows call this too.
function sessionTabs() {
  let list = [];
  for (let t of tabs) {
    let url = tabAddress(t);
    if (url && !url.startsWith("chrome://")) {
      let title = t.browser?.contentTitle || (t.title === "New tab" ? "" : t.title);
      list.push({ url, title, active: t === selected });
    }
  }
  if (list.length) {
    window.coldfoxHadPages = true;
  }
  return list;
}

// Any window writes all of them, so the windows never overwrite each other.
function saveSession(closing) {
  if (ExtBridge.quitting) {
    return;
  }
  let open = [...Services.wm.getEnumerator("coldfox:main")].filter(w => w.sessionTabs && (w === window || !w.closed));
  // a window closed while others stay open is gone for good; the last one is kept
  if (closing === window && open.some(w => w !== window)) {
    open = open.filter(w => w !== window);
  }
  // windows of the restored session that are still opening count as well
  let windows = [...open.map(w => w.sessionTabs()), ...ExtBridge.restoreQueue].filter(w => w.length);
  // an untouched Ctrl+N window must not replace the saved tabs with nothing
  if (!windows.length && !open.some(w => !w.coldfoxLaterWindow || w.coldfoxHadPages)) {
    return;
  }
  let json = JSON.stringify({ windows });
  if (json !== ExtBridge.lastSession) {
    ExtBridge.lastSession = json;
    SafeFile.write(PathUtils.join(PathUtils.profileDir, "session.json"), json, checkSession).catch(e => {
      ExtBridge.lastSession = null; // not written: the next round tries again
      console.error(e);
    });
  }
}

function keepSessionOnClose() {
  // Quitting closes the windows one by one: save while all of them are still there.
  let quitting = () => {
    saveSession();
    savePinned(); // or a restored session and pinned.json disagree, and a tab comes back twice
    ExtBridge.quitting = true;
  };
  Services.obs.addObserver(quitting, "quit-application-granted");
  window.addEventListener("unload", () => {
    Services.obs.removeObserver(quitting, "quit-application-granted");
    saveSession(window);
    if (!PRIVATE && !ExtBridge.quitting) {
      tabs.forEach(rememberClosed); // tab search finds them again; a private window's are gone
    }
    // Only for the last normal window: one closed among others takes its pinned tabs with it.
    // When quitting they are saved already, with every window still there.
    if (!ExtBridge.quitting && ![...Services.wm.getEnumerator("coldfox:main")].some(w => w !== window && !w.closed)) {
      savePinned(window);
    }
    forgetRestored();
  });
  if (!PRIVATE) {
    ExtBridge.allClosed = false;
  }
}

// The last normal window closed but the browser stays (a private window is open): the next
// normal window brings the saved tabs back, like a start (pinned ones: see restorePinned).
function forgetRestored() {
  let others = [...Services.wm.getEnumerator("coldfox:main")].some(w => w !== window && !w.closed);
  if (PRIVATE || ExtBridge.quitting || others || ExtBridge.restoreQueue.length) {
    return;
  }
  ExtBridge.allClosed = true;
}

// The windows in what was saved. What cannot be used is reported with lost().
function checkSession(saved, lost) {
  // older versions saved a plain list of addresses
  let windows = Array.isArray(saved) ? [saved.map(url => ({ url }))] : saved.windows;
  return windows.filter(w => Array.isArray(w) || (lost(), false))
    .map(w => w.filter(t => typeof t?.url === "string" || (lost(), false)))
    .filter(w => w.length);
}

async function readSession() {
  let file = PathUtils.join(PathUtils.profileDir, "session.json");
  let found = await SafeFile.read(file, checkSession);
  // held for a moment by a virus scanner or a backup
  for (let again = 0; found.unreadable && again < 3; again++) {
    await new Promise(resolve => setTimeout(resolve, 300));
    found = await SafeFile.read(file, checkSession);
  }
  return found.value || [];
}

async function startupUrls() {
  if (PRIVATE) {
    return []; // no saved tabs and no home page: the start page
  }
  switch (getSetting("startup")) {
    case "restore": {
      // only the browser's start brings the tabs back: a later window is either one more
      // window of that session, or an empty one (Ctrl+N)
      let reopening = ExtBridge.allClosed;
      ExtBridge.allClosed = false; // only one window brings them back
      if (window.coldfoxLaterWindow && !reopening) {
        return ExtBridge.restoreQueue.shift() || [];
      }
      let [mine = [], ...others] = await readSession();
      ExtBridge.restoreQueue.push(...others);
      others.forEach(() => openNewWindow());
      return mine;
    }
    case "home":
      return [await homeAddress()]; // "example.com" works as in the address bar
    default:
      return [];
  }
}

function clearDataIfAsked() {
  // This is the first thing every window does, so here it learns whether the browser was
  // already running. A second window must not wipe the cookies you are using.
  window.coldfoxLaterWindow = !!ExtBridge.browserStarted;
  // A private window opened from another program does not count as the start: the first
  // normal window after it still brings the tabs back.
  if (!PRIVATE) {
    ExtBridge.browserStarted = true;
  }
  if (!window.coldfoxLaterWindow && getSetting("clearOnExit")) {
    const C = Ci.nsIClearDataService;
    // opening a private window is not the browser starting: keep the cookies in use
    if (!PRIVATE) {
      Services.clearData.deleteData(C.CLEAR_COOKIES | C.CLEAR_DOM_QUOTA | C.CLEAR_ALL_CACHES, { onDataDeleted() {} });
    }
  }
}

// The addresses this window was opened with (see ColdFoxGlue). The engine hands a
// supports-string to the window as a plain string.
function launchUrls(arg) {
  return String(arg?.data ?? arg ?? "").split("\n").filter(Boolean);
}

// What the first window opens. A link that started the browser comes after the saved
// tabs when "Open my tabs from last time" is on, so it never throws the session away.
async function firstUrls(arg, first) {
  let urls = launchUrls(arg);
  if (!first && (!urls.length || getSetting("startup") === "restore")) {
    urls = [...(await startupUrls()), ...urls];
  }
  return urls;
}

window.addEventListener("DOMContentLoaded", async () => {
  applySettings();
  // Loads the engine's block lists (tracking protection, and phishing and malware when the
  // build has a Google key). Firefox does this in its own front end.
  ChromeUtils.idleDispatch(() => ChromeUtils.importESModule("moz-src:///toolkit/components/url-classifier/SafeBrowsing.sys.mjs").SafeBrowsing.init());
  // The same goes for the certificate revocation lists and intermediate certificates, and for
  // Mozilla's list of blocked extensions: without these two calls none of them is kept current.
  ChromeUtils.idleDispatch(() => ChromeUtils.importESModule("moz-src:///security/manager/ssl/RemoteSecuritySettings.sys.mjs").RemoteSecuritySettings.init());
  ChromeUtils.idleDispatch(() => ChromeUtils.importESModule("resource://gre/modules/Blocklist.sys.mjs").Blocklist.loadBlocklistAsync());
  await AdBlock.init();
  window.coldfoxExtensionPaused = (name, mb) => {
    Services.prompt.alert(window, tr("Extension turned off"), tr("{name} used {mb} MB and was turned off to keep Cold Fox light. You can turn it back on in Settings > Extensions.", { name, mb }));
  };
  window.coldfoxExtensionUpdate = name => showToast(tr("{name} has an update that asks for more permissions. See Settings > Extensions.", { name }));
  ExtManager.start();
  window.coldfoxInstallUI = {
    confirm: (name, lines) => Promise.resolve(Services.prompt.confirm(window, tr("Add {name}?", { name: tr(name) }),
      lines.length ? tr("This extension can:") + "\n\n\u2022 " + ColdFoxL10n.permissionLines(lines).join("\n\u2022 ") : tr("This extension asks for no special permissions."))),
    added: name => showToast(tr("{name} added", { name })),
    failed: text => showToast(text),
  };
  ExtManager.watchWebInstalls();
  // the "new version" notice in Settings > About
  ChromeUtils.idleDispatch(() => ChromeUtils.importESModule("resource:///modules/Updates.sys.mjs").ColdFoxUpdates.start());
  await Promise.all([ColdFoxStore.load(), SiteZoom.load()]);
  clearDataIfAsked();
  let first = !Services.prefs.getBoolPref(PREF_SETUP_DONE, false);
  let urls = await firstUrls(window.arguments?.[0], first);
  initChrome(urls);
  uiReady = true;
  renderBookmarks();
  try {
    ColdFoxDefault.upgrade();
  } catch (e) {
    console.error(e);
  }
  if (first) {
    // DuckDuckGo is our default until the user picks something else.
    try {
      await SearchService.init();
      let ddg = (await SearchService.getVisibleEngines()).find(e => /duckduckgo/i.test(e.name));
      if (ddg) {
        await SearchService.setDefault(ddg, 0);
      }
    } catch (e) {
      console.error(e);
    }
    if (!PRIVATE) {
      showSettings("setup"); // the first normal window shows it
    }
  }
}, { once: true });

// ---------- developer runs ----------
// The self test (autotest.js) and the memory benchmark (bench.js) are not part of the
// browser: each is loaded only when its environment variable names a folder to write to.
window.addEventListener("DOMContentLoaded", () => {
  for (let [variable, name] of [["COLDFOX_AUTOTEST", "autotest"], ["COLDFOX_BENCH", "bench"]]) {
    let dir = Services.env.get(variable);
    if (dir) {
      Services.scriptloader.loadSubScript("chrome://coldfox/content/" + name + ".js", window);
      window[name](dir);
    }
  }
}, { once: true });

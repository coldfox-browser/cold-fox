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

const { ExtManager } = ChromeUtils.importESModule("resource:///modules/ExtManager.sys.mjs");
const { ExtensionParent } = ChromeUtils.importESModule("resource://gre/modules/ExtensionParent.sys.mjs");
const { ExtBridge } = ChromeUtils.importESModule("resource:///modules/ExtBridge.sys.mjs");

const SETTINGS_URL = "coldfox://settings";
const NEWTAB_URL = "chrome://coldfox-newtab/content/newtab.html";
const PREF_THEME = "coldfox.theme";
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
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text) || /^(about|data|file|view-source):/i.test(text)) {
    return text;
  }
  if (!/\s/.test(text)) {
    if (LOCAL_ADDRESS.test(text) || PLAIN_HOST.test(text)) {
      return "http://" + text;
    }
    if (DOMAIN.test(text) && hasRealEnding(text)) {
      return "https://" + text;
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
function createBrowser(opts = {}) {
  let b = document.createXULElement("browser");
  if (opts.openWindowInfo) {
    b.openWindowInfo = opts.openWindowInfo;
  }
  if (opts.nextRemoteTabId) {
    b.setAttribute("nextRemoteTabId", opts.nextRemoteTabId);
  }
  b.setAttribute("type", "content");
  b.setAttribute("remote", "true");
  b.setAttribute("maychangeremoteness", "true");
  b.setAttribute("remoteType", E10SUtils.DEFAULT_REMOTE_TYPE);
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
  tab.url = url;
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
  $("home").hidden = !home;
  $("prefs").hidden = !prefs;
  $("content").hidden = home || prefs;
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
  }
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
  tab.node = el("div", { class: "tab", role: "tab" },
    el("span", { class: "dot" }),
    el("span", { class: "title", text: tab.title }),
    el("button", { class: "close", type: "button", title: "Close tab", text: "\u00d7" }));
  tab.node.addEventListener("click", e => {
    if (e.target.classList.contains("close")) {
      closeTab(tab);
    } else {
      selectTab(tab);
    }
  });
  $("tabs").insertBefore(tab.node, $("new-tab"));
  tabs.push(tab);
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
  if (!visit || visit.title === title) {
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
        tab.url = location.spec;
        ExtBridge.emitTab("updated", tab, {
          url: location.spec,
          sameDocument: !!(flags & Ci.nsIWebProgressListener.LOCATION_CHANGE_SAME_DOCUMENT),
        });
        if (!(flags & Ci.nsIWebProgressListener.LOCATION_CHANGE_SAME_DOCUMENT)) {
          AdBlock.resetFor(tab.browser);
        }
        if (!PRIVATE) {
          ColdFoxStore.recordVisit(shownUrl(location.spec), tab.browser.contentTitle);
        }
        refresh();
        renderStar();
      }
    },
    onStateChange(webProgress, request, state) {
      if (webProgress.isTopLevel && (state & Ci.nsIWebProgressListener.STATE_IS_WINDOW)) {
        if (state & Ci.nsIWebProgressListener.STATE_START) {
          tab.loading = true;
          ExtBridge.emitTab("updated", tab, { status: "loading" });
        } else if (state & Ci.nsIWebProgressListener.STATE_STOP) {
          tab.loading = false;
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
    $("urlbar").blur(); // text being typed there belonged to the other tab
    $("formpopup").hidePopup(); // and so did the list under a field
    ExtBridge.emitTab("activated", tab, { previous });
  }
  for (let t of tabs) {
    let on = t === tab;
    t.node.toggleAttribute("selected", on);
    if (t.browser) {
      t.browser.hidden = !on;
      t.browser.docShellIsActive = on;
    }
  }
  updateHome();
  ColdFoxDialogs.sync();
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
    if (!tabs.includes(tab) || tab.browser !== browser) {
      return;
    }
    if (!permit) {
      selectTab(tab); // so the question is about the page on screen
      const P = Services.prompt;
      permit = P.confirmEx(window, "Leave this page?", "Changes you made may not be saved.",
        P.BUTTON_POS_0 * P.BUTTON_TITLE_IS_STRING + P.BUTTON_POS_1 * P.BUTTON_TITLE_IS_STRING,
        "Leave page", "Stay", null, null, {}) === 0;
    }
    if (permit && tabs.includes(tab)) {
      closeTab(tab, true);
    }
  }).catch(console.error);
}

function closeTab(tab, asked) {
  if (!asked && tab.browser?.hasBeforeUnload) {
    askThenClose(tab);
    return;
  }
  let i = tabs.indexOf(tab);
  let closedUrl = tab.browser?.currentURI?.spec || tab.url;
  if (closedUrl && !tab.prefs && !closedUrl.startsWith("chrome:") && closedUrl !== "about:blank") {
    closedTabs.push({ url: closedUrl, title: tab.title });
    closedTabs.splice(0, Math.max(0, closedTabs.length - 25));
  }
  tabs.splice(i, 1);
  if (tab.pinned) {
    savePinned();
  }
  ExtBridge.emitTab("removed", tab);
  tab.browser?.remove();
  sfx("close");
  tab.node.classList.add("closing");
  setTimeout(() => tab.node.remove(), 170);
  if (!tabs.length) {
    // Closing the last tab never quits: you get the start page back.
    newTab(NEWTAB_URL, true);
    return;
  }
  if (selected === tab) {
    selectTab(tabs[Math.min(i, tabs.length - 1)]);
  }
}

function sleep(tab) {
  // a tab showing a refused certificate has no page to come back to after sleeping,
  // and a sleeping tab would drop an open page dialog or permission question
  if (tab.sleeping || !tab.browser || tab.pinned || hasQuestion(tab.browser) || (tab.tlsError && tab.tlsError.url === tab.url)) {
    return;
  }
  tab.saved = saveForWake(tab);
  tab.title = tab.browser.contentTitle || tab.title;
  // A first load that has not arrived yet still shows about:blank; keep the asked-for address.
  let spec = tab.browser.currentURI?.spec;
  if (spec && spec !== "about:blank") {
    tab.url = spec;
  }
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
  if (!tab.sleeping) {
    return;
  }
  tab.browser = createBrowser();
  $("content").append(tab.browser);
  applyScheme(tab.browser);
  attachListeners(tab);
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
  renderPopups();
  for (let t of tabs) {
    paintAudio(t);
    if (t.prefs) {
      t.title = "Settings";
    } else if (t.home) {
      t.title = "New tab";
    } else if (t.browser) {
      t.title = ColdFoxSecurity.problem(t)?.title || t.browser.contentTitle || t.title;
    }
    let label = t.title || t.url;
    if (t.shownTitle !== label) {
      t.shownTitle = label;
      t.node.querySelector(".title").textContent = label;
    }
    if (t.pinned) {
      paintPin(t);
    }
  }
  if (!selected) {
    return;
  }
  let b = selected.browser;
  if (document.activeElement !== $("urlbar")) {
    $("urlbar").value = pageAddress();
  }
  $("back").disabled = !b?.canGoBack;
  $("forward").disabled = !b?.canGoForward;
  $("sleep-now").disabled = !!selected.pinned;
  renderStar();
  ColdFoxReader.render();
  renderShield();
  ColdFoxSecurity.render();
  let winTitle = (selected.title || "Cold Fox") + " \u2013 Cold Fox" + (PRIVATE ? " (Private)" : "");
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

// The page waits for the person: a dialog of its own, or a permission it asked for.
function hasQuestion(browser) {
  return ColdFoxDialogs.has(browser) || ColdFoxPermissionBar.asks(browser);
}

// A tab that is playing a video or sound (YouTube, music, a call) must never fall asleep.
function isMediaPlaying(tab) {
  // Neither may one whose page is waiting for an answer: sleeping would drop the question.
  if (hasQuestion(tab.browser)) {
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
    let awake = tabs.filter(t => !t.sleeping && !t.pending);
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
      selectTab(next);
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
      if (webProgress.isTopLevel && (state & done) === done) {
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
  $("win-close").addEventListener("click", () => window.close());
  window.addEventListener("sizemodechange", paint);
  paint();
}

// ---------- links from other programs ----------
// ColdFoxGlue puts them in window.coldfoxLinks and sends a message. A window that is still
// opening is not listening yet, so it picks them up itself once its tabs are there.
let chromeReady = false;
const takeLinks = () => window.coldfoxLinks?.splice(0) || [];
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
  };
  initTitlebar();
  initUI();
  ColdFoxAgent.init();
  ColdFoxDownloads.init().catch(console.error);
  ColdFoxPasswords.init();
  ColdFoxPermissionBar.init();
  $("new-tab").addEventListener("click", () => {
    newTab();
    $("urlbar").focus();
  });
  $("back").addEventListener("click", () => selected?.browser?.goBack());
  $("forward").addEventListener("click", () => selected?.browser?.goForward());
  $("reload").addEventListener("click", () => selected?.browser?.reload());
  $("sleep-now").addEventListener("click", () => {
    let next = tabs.find(t => t !== selected);
    if (selected && next) {
      sleepByHand(selected, next);
    }
  });
  $("urlbar").addEventListener("keydown", async e => {
    if (e.key === "Enter") {
      $("suggest").hidden = true;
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
  $("urlbar").addEventListener("blur", () => { $("suggest").hidden = true; });
  setInterval(refresh, 1000);
  document.addEventListener("visibilitychange", () => refresh());
  setInterval(saveSession, 5000);
  keepSessionOnClose();
  setInterval(sleepSweep, 10000);
  if (!PRIVATE) {
    followActiveWindow(ExtBridge.host); // extensions and the agent stay out of private windows
  }
  // Saved tabs come as { url, title, active } and wait to be opened before they load;
  // addresses (a link, the home page) come as text and load at once.
  let saved = urls.filter(u => typeof u !== "string");
  let links = [...urls.filter(u => typeof u === "string"), ...takeLinks()];
  chromeReady = true;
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
    }
  };
  window.addEventListener("activate", window.coldfoxTakeOver);
  window.addEventListener("unload", () => {
    if (ExtBridge.host === host) {
      let other = [...Services.wm.getEnumerator("coldfox:main")].find(w => w !== window && w.coldfoxTakeOver);
      other?.coldfoxTakeOver();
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
  $("shield").title = AdBlock.enabled ? n + " ads and trackers blocked on this page" : "Ad blocking is off";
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
  let items = ColdFoxStore.search($("urlbar").value);
  if (!items.length) {
    box.hidden = true;
    return;
  }
  box.replaceChildren(...items.map(it => {
    let row = el("div", { class: "row", "data-url": it.url },
      el("span", { class: "k", text: it.kind === "bookmark" ? "\u2605" : "\u25f7" }),
      el("span", { class: "t", text: it.title }),
      el("span", { class: "u", text: it.url }));
    row.addEventListener("mousedown", e => {
      e.preventDefault();
      box.hidden = true;
      if (selected) {
        wake(selected);
        load(selected, it.url);
      }
    });
    return row;
  }));
  box.dataset.typed = $("urlbar").value;
  box.hidden = false;
}

// Up and Down walk the suggestions. One step past either end brings back what you typed.
function moveSuggestion(step) {
  let box = $("suggest");
  let rows = [...box.children];
  let i = rows.findIndex(r => r.hasAttribute("selected"));
  rows[i]?.removeAttribute("selected");
  let n = rows.length + 1; // the extra place is your own text
  i = ((i + 1 + step + n) % n) - 1;
  rows[i]?.setAttribute("selected", "");
  $("urlbar").value = rows[i]?.dataset.url ?? box.dataset.typed;
}

// ---------- session (restore tabs) ----------
// session.json holds every open window: { windows: [[{ url, title, active }]] }.

// This window's part of it. The other windows call this too.
function sessionTabs() {
  let list = [];
  for (let t of tabs) {
    // a page that has not arrived yet still reads as about:blank
    let spec = t.browser?.currentURI?.spec;
    let url = !spec || spec === "about:blank" ? t.url : spec;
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
    // a second file first, so a crash half way leaves the old session whole
    let file = PathUtils.join(PathUtils.profileDir, "session.json");
    IOUtils.writeUTF8(file, json, { tmpPath: file + ".tmp" }).catch(console.error);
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

async function readSession() {
  try {
    let saved = await IOUtils.readJSON(PathUtils.join(PathUtils.profileDir, "session.json"));
    // older versions saved a plain list of addresses
    let windows = Array.isArray(saved) ? [saved.map(url => ({ url }))] : saved.windows;
    return windows.map(w => w.filter(t => typeof t?.url === "string")).filter(w => w.length);
  } catch (e) {
    return []; // nothing saved
  }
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
      return [getSetting("homepage")];
    default:
      return [];
  }
}

function clearDataIfAsked() {
  // This is the first thing every window does, so here it learns whether the browser was
  // already running. A second window must not wipe the cookies you are using.
  window.coldfoxLaterWindow = !!ExtBridge.browserStarted;
  ExtBridge.browserStarted = true;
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
  await AdBlock.init();
  ExtManager.onPaused = (name, mb) => {
    Services.prompt.alert(window, "Extension turned off", name + " used " + mb + " MB and was turned off to keep Cold Fox light. You can turn it back on in Settings > Extensions.");
  };
  ExtManager.start();
  window.coldfoxInstallUI = {
    confirm: (name, lines) => Promise.resolve(Services.prompt.confirm(window, "Add " + name + "?",
      lines.length ? "This extension can:\n\n\u2022 " + lines.join("\n\u2022 ") : "This extension asks for no special permissions.")),
    added: name => showToast(name + " added"),
    failed: text => showToast(text),
  };
  ExtManager.watchWebInstalls();
  await ColdFoxStore.load();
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
    showSettings("setup");
  }
}, { once: true });

// ---------- headless self test (only when COLDFOX_AUTOTEST=<dir> is set) ----------
async function autotest(dir) {
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const log = msg => IOUtils.writeUTF8(PathUtils.join(dir, "log.txt"), msg + "\n", { mode: "appendOrCreate" });
  const snap = async name => {
    let w = window.innerWidth, h = window.innerHeight;
    let c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    c.getContext("2d").drawWindow(window, 0, 0, w, h, "rgb(255,255,255)");
    let blob = await new Promise(r => c.toBlob(r, "image/png"));
    await IOUtils.write(PathUtils.join(dir, name + ".png"), new Uint8Array(await blob.arrayBuffer()));
    await log("snap " + name + " " + w + "x" + h);
  };
  const snapFlags = async (name, flags) => {
    let w = window.innerWidth, h = window.innerHeight;
    let c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    c.getContext("2d").drawWindow(window, 0, 0, w, h, "rgb(255,255,255)", flags);
    let blob = await new Promise(r => c.toBlob(r, "image/png"));
    await IOUtils.write(PathUtils.join(dir, name + ".png"), new Uint8Array(await blob.arrayBuffer()));
  };
  window.addEventListener("unhandledrejection", e => log("rejection: " + e.reason + " " + e.reason?.stack));
  window.addEventListener("error", e => log("window error: " + e.message + " @" + e.filename + ":" + e.lineno));
  Services.console.registerListener({ observe(msg) {
    let t = msg.message || "";
    if (/ColdFox|xtension|shutdown|Error/i.test(t) && !/ErrorCount/.test(t)) {
      IOUtils.writeUTF8(PathUtils.join(dir, "console.txt"), t.slice(0, 600) + "\n---\n", { mode: "appendOrCreate" });
    }
  } });
  try {
    await wait(2500);
    try {
      await SearchService.init();
      let all = await SearchService.getEngines();
      let vis = await SearchService.getVisibleEngines();
      await log("search: engines=" + all.length + " visible=" + vis.length + " default=" + SearchService.defaultEngine?.name + " region=" + Services.prefs.getStringPref("browser.search.region", "(unset)") + " locale=" + Services.locale.appLocaleAsBCP47);
    } catch (e) {
      await log("search init ERROR: " + e + "\n" + e.stack);
    }
    try {
      const { AddonManager } = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
      let addons = await AddonManager.getAllAddons();
      await log("addons: " + addons.length + " " + addons.map(a => a.id).join(","));
      await log("sig required pref=" + Services.prefs.getBoolPref("xpinstall.signatures.required", "unset") + " webextensions=" + (typeof WebExtensionPolicy));
    } catch (e) {
      await log("addon manager ERROR: " + e + "\n" + e.stack);
    }
    for (let i = 0; i < 40 && !$("setup-pages").children.length; i++) {
      await wait(250);
    }
    await snap("1-welcome");
    const names = ["welcome", "look", "layout", "sleep", "search", "startup", "privacy", "import", "default", "done"];
    for (let i = 1; i < names.length; i++) {
      $("setup-next").click();
      await wait(500);
      if (names[i] === "search") {
        let btns = [...document.querySelectorAll(".choice")];
        let bing = btns.find(b => b.textContent.startsWith("Bing"));
        bing.click();
        await wait(800);
        await log("engine click Bing: default=" + SearchService.defaultEngine.name + " selectedUI=" + [...document.querySelectorAll(".choice[selected] b")].map(b => b.textContent).join(","));
        btns.find(b => b.textContent.startsWith("Wikipedia")).click();
        await wait(800);
        await log("engine click Wikipedia: default=" + SearchService.defaultEngine.name);
      }
      if (names[i] === "layout") {
        document.querySelectorAll(".choice")[1].click(); // tabs on top
        document.querySelectorAll(".choice")[3].click(); // compact
      }
      if (names[i] === "privacy") {
        document.querySelectorAll(".choice")[1].click(); // strict
      }
      await snap((i + 1) + "-" + names[i]);
      await log(names[i] + ": " + [...document.querySelectorAll(".choice b")].map(b => b.textContent).join(", "));
    }
    let sources = await ColdFoxImport.detect();
    await log("import sources: " + sources.map(x => x.label).join("; "));
    for (let src of sources) {
      let r = await ColdFoxImport.run(src);
      await log("import from " + src.label + ": " + JSON.stringify(r) + " total bm=" + ColdFoxStore.bookmarks.length + " hist=" + ColdFoxStore.history.length);
    }
    await log("is default browser: " + ColdFoxDefault.isDefault());
    await log("suggest 'a': " + JSON.stringify(ColdFoxStore.search("a", 3).map(x => x.title)));
    $("setup-next").click();
    await wait(800);
    await log("setup done pref: " + Services.prefs.getBoolPref(PREF_SETUP_DONE) + " sleep=" + getSetting("sleep") + " theme=" + getSetting("theme") + " layout=" + getSetting("layout") + " tracking=" + getSetting("tracking") + " cookieBehavior=" + Services.prefs.getIntPref("network.cookie.cookieBehavior"));
    await snap("11-browser");
    $("win-max").click();
    await wait(800);
    await log("after maximize click: state=" + window.windowState + " attr=" + document.documentElement.hasAttribute("maximized"));
    $("win-max").click();
    await wait(800);
    await log("after restore click: state=" + window.windowState + " attr=" + document.documentElement.hasAttribute("maximized"));
    // Real page load.
    let t = newTab("https://example.com/");
    await wait(8000);
    await log("page: url=" + t.browser.currentURI.spec + " title=" + t.browser.contentTitle);
    {
      const u = s => Services.io.newURI(s);
      await AdBlock.ready;
      await log("adblock rules=" + AdBlock.ruleCount + " ads.doubleclick.net=" + AdBlock.shouldBlock(u("https://ads.doubleclick.net/x.js")) + " example.com=" + AdBlock.shouldBlock(u("https://example.com/")) + " yandex.ru/ads=" + AdBlock.shouldBlock(u("https://yandex.ru/ads/x")) + " yandex.ru/=" + AdBlock.shouldBlock(u("https://yandex.ru/")));
      let page = "data:text/html,<img src='https://ad.doubleclick.net/a.gif'><img src='https://www.googleadservices.com/b.gif'><script src='https://static.criteo.net/c.js'></script><p>hi</p>";
      let t2 = newTab(page);
      await wait(6000);
      await log("blocked on test page: " + AdBlock.countFor(t2.browser) + " total=" + AdBlock.blocked);
      await snap("13-adblock");
      try {
        let n = await AdBlock.update();
        await log("adblock updated rules=" + n + " ads.doubleclick.net=" + AdBlock.shouldBlock(u("https://pagead2.googlesyndication.com/x")) + " example.com=" + AdBlock.shouldBlock(u("https://example.com/")));
      } catch (e) {
        await log("adblock update ERROR " + e);
      }
      closeTab(t2);
      let site = Services.env.get("COLDFOX_TESTSITE");
      if (site) {
        AdBlock._load("127.0.0.1###site-rule");
        let t3 = newTab(site + "ads.html");
        await wait(5000);
        let wg = t3.browser.browsingContext.currentWindowGlobal;
        let actor = wg.getActor("ColdFoxAdBlock");
        let out = {};
        for (let sel of ["#generic-ad", ".adsbygoogle", "#site-rule", "#content-text"]) {
          out[sel] = await actor.probe(sel);
        }
        await log("cosmetic probe: " + JSON.stringify(out));
        closeTab(t3);
        // Extensions: install a marker extension and see its content script run.
        ExtManager.onPaused = null;
        const yes = async () => true;
        const dir = Services.env.get("COLDFOX_AUTOTEST").replace(/autotest$/, "autotest-site");
        Services.prefs.setBoolPref("xpinstall.signatures.required", false); // the two test extensions are unsigned
        try {
          let a = await ExtManager.installFromFile(PathUtils.join(dir, "test-marker.xpi"), yes);
          await log("ext installed: " + a.name + " active=" + a.isActive);
          let t4 = newTab(site + "ads.html");
          await wait(5000);
          let probe = await t4.browser.browsingContext.currentWindowGlobal.getActor("ColdFoxAdBlock").probe("html[data-coldfox-ext]");
          await log("content script ran: " + (probe !== "missing") + " (" + probe + ")");
          closeTab(t4);
          let h = await ExtManager.installFromFile(PathUtils.join(dir, "memory-hog.xpi"), yes);
          await wait(6000);
          await log("ext list: " + JSON.stringify(await ExtManager.list()));
          {
            let seen = new Set();
            await new Promise(res => Cc["@mozilla.org/memory-reporter-manager;1"].getService(Ci.nsIMemoryReporterManager).getReports(
              { callback(p, path, k, u, amount) { if (path.includes("moz-extension") && seen.size < 12 && amount > 1000000) seen.add(p + " | " + path + " = " + amount); } }, null, { callback: res }, null, false));
            await log("ext reports: " + [...seen].join("\n"));
          }
          Services.prefs.setIntPref("coldfox.ext.limitMB", 50);
          await log("enforce start");
          let stopped = await Promise.race([ExtManager.enforce(), new Promise(r => setTimeout(() => r("TIMEOUT"), 15000))]);
          await log("enforce stopped: " + JSON.stringify(stopped));
          await wait(10000);
          await log("ext list +10s: " + JSON.stringify((await ExtManager.list()).map(x => x.name + ":" + x.mb + "MB:" + x.enabled)));
          let pol = WebExtensionPolicy.getByID("hog@coldfox.test");
          await log("policy still registered: " + !!pol + " active=" + pol?.active);
          await log("ext list after: " + JSON.stringify(await ExtManager.list()));
          await ExtManager.remove("hog@coldfox.test");
          await ExtManager.remove("marker@coldfox.test");
          await log("ext after remove: " + (await ExtManager.list()).length);
          try {
            let u = await ExtManager.installFromUrl("https://addons.mozilla.org/en-US/firefox/addon/ublock-origin/", async (name, lines) => { await log("amo confirm: " + name + " | " + lines.join("; ")); return true; });
            await wait(5000);
            await log("amo installed: " + u.name + " " + u.version + " active=" + u.isActive);
            await ExtManager.remove(u.id);
          } catch (e) {
            await log("amo ERROR: " + e.message);
          }
          await ExtManager.installFromFile(PathUtils.join(dir, "test-marker.xpi"), yes);
          await showSettings("settings");
          for (let i = 0; i < 12 && document.querySelector("#setup-pages h1")?.textContent !== "Extensions"; i++) {
            $("setup-next").click();
            await wait(300);
          }
          await wait(1500);
          await snap("14-extensions-page");
          $("setup-back").click();
          await ExtManager.remove("marker@coldfox.test");
        } catch (e) {
          await log("ext ERROR: " + e + "\n" + e.stack);
        }
      }
      selectTab(t);
    }
    {
      // Shortcuts, menus, tab strip gestures.
      const key = (k, o = {}) => window.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o }));
      let n0 = tabs.length;
      key("t", { ctrlKey: true });
      await wait(300);
      await log("ctrl+T: tabs " + n0 + " -> " + tabs.length + "; new-tab button right after last tab: " + ($("new-tab").previousElementSibling === tabs[tabs.length - 1].node));
      key("w", { ctrlKey: true });
      await wait(300);
      await log("ctrl+W: tabs=" + tabs.length);
      key("T", { ctrlKey: true, shiftKey: true });
      await wait(300);
      await log("ctrl+shift+T reopened: tabs=" + tabs.length + " url=" + tabs[tabs.length - 1].url);
      key("Tab", { ctrlKey: true });
      await wait(200);
      await log("ctrl+Tab selected index " + tabs.indexOf(selected));
      key("2", { ctrlKey: true });
      await log("ctrl+2 selected index " + tabs.indexOf(selected));
      key("+", { ctrlKey: true });
      await wait(300);
      await log("zoom after ctrl++: " + selected.browser.fullZoom);
      key("0", { ctrlKey: true });
      key("f", { ctrlKey: true });
      await wait(200);
      $("find-input").value = "domain";
      $("find-input").dispatchEvent(new Event("input"));
      await wait(1500);
      await log("find bar open=" + !$("findbar").hidden + " count='" + $("find-count").textContent + "'");
      await snap("15-findbar");
      key("Escape");
      tabs[1].node.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 120, clientY: 60 }));
      await wait(300);
      await log("tab menu items: " + [...document.querySelectorAll("#ctxmenu .item")].map(b => b.firstChild.textContent).join(" | "));
      await snap("16-tabmenu");
      closeMenu();
      pageMenu(selected.browser, { screenX: window.mozInnerScreenX + 500, screenY: window.mozInnerScreenY + 300, linkURL: "https://example.org/", linkText: "x", selection: "hello world", editable: false });
      await log("page menu items: " + [...document.querySelectorAll("#ctxmenu .item")].map(b => b.firstChild.textContent).join(" | "));
      await snap("17-pagemenu");
      closeMenu();
      let before = tabs.length;
      tabs[tabs.length - 1].node.dispatchEvent(new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 }));
      await wait(300);
      await log("middle click closes: tabs " + before + " -> " + tabs.length);
      let sel0 = tabs.indexOf(selected);
      $("tabs").dispatchEvent(new WheelEvent("wheel", { deltaY: 100, bubbles: true, cancelable: true }));
      await log("wheel over tabs: selected " + sel0 + " -> " + tabs.indexOf(selected));
    }
    ColdFoxStore.toggleBookmark(t.browser.contentTitle, t.browser.currentURI.spec);
    renderStar();
    $("bookmarks-btn").click();
    await wait(300);
    await snap("12-page-bookmarks");
    $("bookmarks-btn").click();
    await log("star on: " + $("star").hasAttribute("on"));
    // Sleeping: make the first tab old and sweep.
    let first = tabs.find(x => x.browser);
    first.lastActive = 0;
    Services.prefs.setIntPref(PREF_SLEEP, 10); // sleeping is off by default
    sleepSweep();
    await sleepSweep(); // the same sweep: it asks pages before it lets them sleep
    await log("first tab sleeping=" + first.sleeping + " browser=" + (first.browser ? "alive" : "freed"));
    await snap("8-sleeping");
    selectTab(first);
    await wait(3000);
    await log("after click: sleeping=" + first.sleeping + " url=" + first.browser?.currentURI?.spec);
    await snap("9-woke");
    {
      // Start page and themes.
      $("setup").hidden = true;
      let h = newTab();
      await wait(1500);
      await log("home tab has no browser: " + (h.browser === null) + " home visible: " + !$("home").hidden + " widgets: " + [...document.querySelectorAll("#home .card h3")].map(x => x.textContent).join(", "));
      await snap("18-home-dark");
      for (let th of ["glass", "light"]) {
        setSetting("theme", th);
        await wait(500);
        await snap("19-home-" + th);
      }
      setSetting("theme", "glass");
      {
        // Does backdrop-filter blur what is behind it? Stripes + glass boxes in different places.
        let box = document.createElement("div");
        box.id = "blurtest";
        box.style.cssText = "position:fixed;inset:0;z-index:99;background:repeating-linear-gradient(90deg,#f33 0 12px,#fff 12px 24px,#33f 24px 36px);";
        box.innerHTML = '<div style="position:absolute;left:60px;top:60px;width:300px;height:200px;background:rgba(255,255,255,.2);backdrop-filter:blur(20px)"></div>' +
          '<div style="position:absolute;left:420px;top:60px;width:300px;height:200px;background:rgba(255,255,255,.2);-moz-backdrop-filter:blur(20px);animation:fadeIn .3s both"></div>';
        document.body.append(box);
        await wait(800);
        await snapFlags("20-blur-plain", 0);
        await snapFlags("20-blur-layers", 8);
        box.remove();
      }
      setSetting("theme", "dark");
      sfx("done");
      {
        const script = "var c=['video/mp4; codecs=avc1.42E01E','audio/mp4; codecs=mp4a.40.2','video/webm; codecs=vp9','video/webm; codecs=vp8','video/mp4; codecs=av01.0.05M.08','audio/webm; codecs=opus'];" +
          "document.title=navigator.userAgent+' | '+c.map(function(x){return x.slice(0,34)+'='+(MediaSource.isTypeSupported(x)?1:0)}).join(', ')";
        let t = newTab("data:text/html,<title>x</title><script>" + encodeURIComponent(script) + "<\/script>");
        await wait(2500);
        await log("ua + codecs: " + t.browser.contentTitle);
        closeTab(t);
      }
      {
        // Toolbar button + popup of an extension (needs the tabs/action glue).
        let { AddonManager } = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
        let dirFile = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
        dirFile.initWithPath("C:\\dev\\cold-fox\\testext");
        if (dirFile.exists()) {
          let page = newTab("https://example.com/", true);
          await wait(3000);
          try {
            await AddonManager.installTemporaryAddon(dirFile);
          } catch (e) {
            await log("test addon failed: " + e);
          }
          await wait(2500);
          let btn = document.querySelector('.extact[data-ext="testbutton@coldfox.test"]');
          await log("ext button: " + (btn ? "yes badge=" + (btn.querySelector(".extbadge")?.textContent || "-") + " icon=" + !!btn.querySelector("img") : "no") + " actions=" + ExtBridge.actions.size);
          if (btn) {
            btn.click();
            await wait(300);
            await log("ext popup url wanted: " + document.querySelector("#extpopup browser")?.getAttribute("remoteType") + " err=" + (window.__popupErr || "-"));
            await log("ext popup: " + (extPopup ? extPopup.browser.contentTitle + " | " + extPopup.browser.currentURI.spec : "none"));
            closeExtPopup();
          }
          let ext = await AddonManager.getAddonByID("testbutton@coldfox.test");
          await ext?.uninstall();
          closeTab(page);
        }
      }
      {
        // Password manager: sign in on a form, accept the save bar, reload and see the form filled.
        let site = Services.env.get("COLDFOX_TESTSITE");
        if (site) {
          for (let l of await Services.logins.getAllLogins()) {
            await Services.logins.removeLoginAsync(l);
          }
          Services.prefs.setBoolPref("signon.userInputRequiredToCapture", false);
          Services.prefs.setBoolPref("signon.debug", true);
          window.__pwlog = [];
          Services.console.registerListener({ observe(m) { if (/ogin|ignored|Handling/i.test(m.message)) { window.__pwlog.push(m.message.slice(0, 160)); } } });
          {
            let { LoginManagerParent } = ChromeUtils.importESModule("resource://gre/modules/LoginManagerParent.sys.mjs");
            let orig = LoginManagerParent.prototype.receiveMessage;
            LoginManagerParent.prototype.receiveMessage = function (m) {
              (window.__cfh ||= []).push("pwmsg " + m.name);
              return orig.call(this, m);
            };
            let origD = LoginManagerParent.prototype.showDoorhanger;
          }
          let t = newTab(site + "login.html");
          await wait(2500);
          t.browser.messageManager.loadFrameScript("data:,var d=content.document; d.getElementById('u').setUserInput('anna'); d.getElementById('p').setUserInput('sekret123'); d.getElementById('f').requestSubmit();", false);
          await wait(3500);
          let actorDbg = "";
          try {
            let wg = t.browser.browsingContext.currentWindowGlobal;
            actorDbg = "actor=" + !!wg.getActor("LoginManager") + " enabled=" + Services.prefs.getBoolPref("signon.rememberSignons") + " url=" + t.browser.currentURI.spec;
          } catch (e) {
            actorDbg = "actorErr=" + e;
          }
          let vis = await new Promise(res => {
            let mm = t.browser.messageManager;
            mm.addMessageListener("cf:vis", m => res(m.data));
            mm.loadFrameScript("data:,sendAsyncMessage('cf:vis', {v: content.document.visibilityState, rs: content.document.readyState, sel: " + (t === selected) + "});", false);
            setTimeout(() => res("timeout"), 3000);
          });
          let lh = await new Promise(res => {
            let mm = t.browser.messageManager;
            mm.addMessageListener("cf:lh", m => res(m.data));
            mm.loadFrameScript("data:,var {LoginHelper} = ChromeUtils.importESModule('resource://gre/modules/LoginHelper.sys.mjs'); sendAsyncMessage('cf:lh', {en: LoginHelper.enabled, uir: LoginHelper.userInputRequiredToCapture, priv: content.docShell.browsingContext.usePrivateBrowsing, pcap: LoginHelper.privateBrowsingCaptureEnabled, rt: Services.appinfo.processType});", false);
            setTimeout(() => res("timeout"), 3000);
          });
          await log("pwlh " + JSON.stringify(lh));
          await log("pwvis " + JSON.stringify(vis));
          await log("pwlog " + JSON.stringify(window.__pwlog.filter(x => /ignored|Handling|Sending|submi/i.test(x)).slice(0, 12)));
          await log("pwdbg " + actorDbg + " cfh=" + JSON.stringify((window.__cfh || []).filter(x => /^pw/.test(x))));
          {
            // The engine decides when a form was submitted by a person; a headless run cannot fake that,
            // so hand our prompter a login the way the engine would.
            let info = Cc["@mozilla.org/login-manager/loginInfo;1"].createInstance(Ci.nsILoginInfo);
            info.init(site.replace(/\/$/, ""), site.replace(/\/$/, ""), null, "anna", "sekret123", "user", "pass");
            Cc["@mozilla.org/login-manager/prompter;1"].getService(Ci.nsILoginManagerPrompter).promptToSavePassword(t.browser, info, false, false, "", undefined);
          }
          let shown = !$("pwbar").hidden;
          let text = $("pwbar").querySelector(".pw-text").textContent;
          if (shown) {
            $("pwbar").querySelector(".pw-yes").click();
          }
          await wait(800);
          let saved = await Services.logins.getAllLogins();
          t.browser.loadURI(Services.io.newURI(site + "login.html"), { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() });
          await wait(3500);
          let filled = await new Promise(res => {
            let mm = t.browser.messageManager;
            mm.addMessageListener("cf:filled", m => res(m.data));
            mm.loadFrameScript("data:,sendAsyncMessage('cf:filled', {u: content.document.getElementById('u')?.value, p: content.document.getElementById('p')?.value});", false);
            setTimeout(() => res("timeout"), 4000);
          });
          await log("passwords: barShown=" + shown + " text=" + text + " saved=" + saved.length + (saved[0] ? " user=" + saved[0].username : "") + " refill=" + JSON.stringify(filled));
          closeTab(t);
          for (let l of await Services.logins.getAllLogins()) {
            await Services.logins.removeLoginAsync(l);
          }
        }
      }
      {
        // Middle click on a link opens it in a new background tab.
        let site = Services.env.get("COLDFOX_TESTSITE");
        if (site) {
          let t = newTab(site + "links.html");
          await wait(3000);
          let before = tabs.length;
          t.browser.messageManager.loadFrameScript("data:,content.document.getElementById('l').dispatchEvent(new content.MouseEvent('auxclick', {button: 1, bubbles: true, cancelable: true}));", false);
          await wait(1500);
          await log("middle click: tabsAdded=" + (tabs.length - before) + " selectedStays=" + (selected === t) + " newUrl=" + (tabs[tabs.length - 1]?.url || "-"));
          for (let x2 of tabs.filter(q => q !== t && q.url?.includes("popup.html"))) {
            closeTab(x2);
          }
          closeTab(t);
        }
      }
      {
        // Pop-up blocking: a page that opens a window by itself is blocked and listed.
        let site = Services.env.get("COLDFOX_TESTSITE");
        if (site) {
          let before = tabs.length;
          let t = newTab(site + "popup.html");
          await wait(4000);
          let cnt = t.browser.popupAndRedirectBlocker.getBlockedPopupCount();
          renderPopups();
          await log("popup: blocked=" + cnt + " tabsOpened=" + (tabs.length - before - 1) + " iconShown=" + !$("popup-btn").hidden);
          closeTab(t);
        }
      }
      {
        // Print to PDF and Save page, both into the test download folder.
        let site = Services.env.get("COLDFOX_TESTSITE");
        if (site) {
          let dlDir = PathUtils.join(Services.env.get("COLDFOX_AUTOTEST"), "dl");
          await IOUtils.makeDirectory(dlDir);
          Services.prefs.setIntPref("browser.download.folderList", 2);
          Services.prefs.setStringPref("browser.download.dir", dlDir);
          let t = newTab(site + "links.html");
          await wait(3000);
          await log("pt: selectedIsT=" + (selected === t) + " url=" + selected?.browser?.currentURI?.spec + " title=" + selected?.title);
          let html = await ColdFoxPageTools.save();
          let text = html ? await IOUtils.readUTF8(html) : "";
          await log("save: file=" + (html ? PathUtils.filename(html) : "none") + " len=" + text.length + " hasBody=" + /<body/i.test(text) + " toast=" + $("toast").textContent + " ptlog=" + JSON.stringify(window.__ptlog || []));
          let pdf = await ColdFoxPageTools.print();
          let pdfSize = pdf ? (await IOUtils.stat(pdf)).size : 0;
          let head = pdf ? new TextDecoder().decode((await IOUtils.read(pdf, { maxBytes: 5 }))) : "";
          await log("print: file=" + (pdf ? PathUtils.filename(pdf) : "none") + " size=" + pdfSize + " head=" + head + " urlAfter=" + selected?.browser?.currentURI?.spec);
          await wait(1500);
          await log("print later: size=" + (pdf ? (await IOUtils.stat(pdf)).size : 0));
          closeTab(t);
        }
      }
      {
        // Developer panel: console runs code in the page, elements tab lists the DOM.
        let site = Services.env.get("COLDFOX_TESTSITE");
        if (site) {
          let t = newTab(site + "links.html");
          await wait(3000);
          ColdFoxDevTools.open("console");
          await ColdFoxDevTools.run("console.log('hi'); document.title + ' ' + (1 + 2)");
          await ColdFoxDevTools.run("nope.x");
          let lines = [...document.querySelectorAll("#dev-out .devline")].map(x => x.className.replace("devline ", "") + ":" + x.textContent);
          ColdFoxDevTools.open("elements");
          await wait(800);
          await log("devtools: console=" + JSON.stringify(lines) + " tree=" + JSON.stringify($("dev-out").textContent.split("\n").slice(0, 4)));
          ColdFoxDevTools.toggle();
          await log("devtools: closed=" + $("devpanel").hidden);
          closeTab(t);
        }
      }
      {
        // Downloads: a file served as octet-stream must be saved without a dialog and listed.
        let site = Services.env.get("COLDFOX_TESTSITE");
        if (site) {
          let dlDir = PathUtils.join(Services.env.get("COLDFOX_AUTOTEST"), "dl");
          await IOUtils.makeDirectory(dlDir);
          Services.prefs.setIntPref("browser.download.folderList", 2);
          Services.prefs.setStringPref("browser.download.dir", dlDir);
          let probe = await fetch(site + "test.bin").then(r => r.status + " " + r.headers.get("content-type"), e => "fetch failed " + e);
          await log("download probe: " + probe);
          let t = newTab(site + "test.bin");
          let seen = [];
          t.browser.addProgressListener({
            QueryInterface: ChromeUtils.generateQI(["nsIWebProgressListener", "nsISupportsWeakReference"]),
            onStateChange(w, req, flags, status) { seen.push("S" + flags.toString(16) + "/" + status.toString(16) + (req?.contentType ? ":" + req.contentType : "")); },
            onLocationChange() {}, onProgressChange() {}, onStatusChange() {}, onSecurityChange() {}, onContentBlockingEvent() {},
          }, Ci.nsIWebProgress.NOTIFY_STATE_ALL);
          await wait(6000);
          await log("download states: " + seen.slice(0, 12).join(" ") + " helper=" + JSON.stringify(window.__cfh || []));
          await log("download diag: list=" + !!ColdFoxDownloads.list + " all=" + (ColdFoxDownloads.list ? (await ColdFoxDownloads.list.getAll()).length : "-") + " url=" + t.browser.currentURI.spec + " title=" + t.browser.contentTitle + " ct=" + t.browser.documentContentType);
          let d = ColdFoxDownloads.items[0];
          let exists = d?.target?.path ? await IOUtils.exists(d.target.path) : false;
          await log("download: items=" + ColdFoxDownloads.items.length + " succeeded=" + !!d?.succeeded + " size=" + d?.totalBytes + " file=" + (d ? PathUtils.filename(d.target.path) : "-") + " exists=" + exists + " btnHidden=" + $("dl-btn").hidden);
          ColdFoxDownloads.open();
          await wait(300);
          await log("download panel rows: " + document.querySelectorAll("#dlpanel .dlrow").length);
          ColdFoxDownloads.close();
          closeTab(t);
        }
      }
      {
        // AI agent link: off by default, then on, read a page through the local MCP server.
        let offBefore = !ColdFoxAgent.server.running;
        let t = newTab("https://example.com/");
        await wait(5000);
        ColdFoxAgent.setEnabled(true);
        const call = (body, auth = true) => fetch(ColdFoxAgent.url, { method: "POST", headers: { "Content-Type": "application/json", ...(auth ? { Authorization: "Bearer " + ColdFoxAgent.token } : {}) }, body: JSON.stringify(body) });
        try {
          let noKey = await call({ jsonrpc: "2.0", id: 1, method: "ping" }, false);
          let init = await (await call({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} })).json();
          let list = await (await call({ jsonrpc: "2.0", id: 2, method: "tools/list" })).json();
          let read = await (await call({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "read_page", arguments: { tab_id: t.id } } })).json();
          let shot = await (await call({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "screenshot", arguments: {} } })).json();
          await log("agent: offBefore=" + offBefore + " noKey=" + noKey.status + " init=" + init.result?.serverInfo?.name + " tools=" + list.result?.tools?.length +
            " read=" + (read.result?.content?.[0]?.text || JSON.stringify(read)).slice(0, 260).replace(/\s+/g, " ") + " shot=" + (shot.result?.content?.[0]?.data?.length || JSON.stringify(shot).slice(0, 120)));
        } catch (e) {
          await log("agent failed: " + e);
        }
        ColdFoxAgent.setEnabled(false);
        let after = await fetch(ColdFoxAgent.url).then(() => "still answers", () => "closed");
        await log("agent after off: " + after);
        closeTab(t);
      }
      {
        // Is the "Add to Firefox" web API there on addons.mozilla.org?
        let t = newTab("https://addons.mozilla.org/en-US/firefox/addon/ublock-origin/");
        await wait(9000);
        let got = await new Promise(res => {
          let mm = t.browser.messageManager;
          mm.addMessageListener("cf:amo", m => res(m.data));
          mm.loadFrameScript("data:,sendAsyncMessage('cf:amo', {api: typeof content.navigator.mozAddonManager, host: content.location.host, ua: content.navigator.userAgent.slice(-30), button: !!content.document.querySelector('.AMInstallButton, .InstallButtonWrapper, [class*=InstallButton]')})", false);
          setTimeout(() => res("timeout"), 6000);
        });
        await log("amo page: " + JSON.stringify(got));
        closeTab(t);
      }
      {
        // Page colour scheme must survive sleeping and waking a tab.
        const page = "data:text/html,<title>x</title><script>document.title=matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'</script>";
        let res = [];
        for (let th of ["dark", "light"]) {
          setSetting("theme", th);
          let t = newTab(page);
          await wait(2500);
          let a = t.browser.contentTitle;
          sleep(t);
          await wait(500);
          wake(t);
          await wait(2500);
          res.push(th + ": before=" + a + " after wake=" + t.browser.contentTitle);
          closeTab(t);
        }
        setSetting("theme", "dark");
        await log("colour scheme in pages -> " + res.join("; "));
      }
      {
        let st = openSettings();
        await wait(2500);
        await log("settings tab: prefs=" + st.prefs + " nav=" + document.querySelectorAll("#prefs .pnavitem").length + " rows=" + document.querySelectorAll("#prefs .prow").length + " content hidden=" + $("content").hidden);
        await snap("21-settings-general");
        for (let i of [1, 4, 6]) {
          document.querySelectorAll("#prefs .pnavitem")[i].click();
          await wait(500);
          await snap("21-settings-" + i);
        }
        document.querySelectorAll("#prefs .pnavitem")[4].click();
        await wait(300);
        document.querySelectorAll("#prefs .pnavitem")[1].click();
        await wait(300);
        document.querySelector("#prefs .pdd > button").click();
        await wait(300);
        await snap("21-settings-dropdown");
        document.querySelectorAll("#prefs .pdmenu button")[1].click();
        await log("dropdown pick: theme=" + getSetting("theme") + " contentScheme=" + Services.prefs.getIntPref("layout.css.prefers-color-scheme.content-override"));
        setSetting("theme", "dark");
        document.querySelectorAll("#prefs .pnavitem")[4].click();
        await wait(300);
        let sw = document.querySelector("#prefs .pswitch");
        let before = getSetting("gpc");
        document.querySelectorAll("#prefs .pswitch")[0].click();
        await log("toggle click: gpc before=" + before + " after=" + getSetting("gpc"));
        document.querySelectorAll("#prefs .pswitch")[0].click();
        let search = $("prefs-search");
        search.value = "memory";
        search.dispatchEvent(new Event("input"));
        await wait(300);
        await log("search 'memory': rows shown=" + [...document.querySelectorAll("#prefs .prow")].filter(r => !r.hidden).length);
        await snap("21-settings-search");
      }
      for (let t of [...tabs]) {
        closeTab(t);
      }
      await wait(400);
      await log("after closing all tabs: tabs=" + tabs.length + " home=" + !!selected?.home + " home visible=" + !$("home").hidden);
      await log("sounds ok, tab count " + tabs.length);
    }
  } catch (e) {
    await log("ERROR " + e + "\n" + e.stack);
  }
  try {
    // A tab that plays sound is never put to sleep.
    let site = Services.env.get("COLDFOX_TESTSITE");
    if (site) {
      Services.prefs.setIntPref("media.autoplay.default", 0);
      let keep = selected;
      let m = newTab(site + "media.html");
      await wait(4000);
      let playing = isMediaPlaying(m);
      let other = newTab(site + "links.html");
      await wait(1500);
      for (let t of tabs) {
        t.lastActive = 0;
      }
      other.lastActive = Date.now();
      sleepSweep();
      await log("media: playing=" + playing + " title=" + m.browser?.contentTitle + " mediaTabAsleep=" + m.sleeping + " plainTabsAsleep=" + tabs.filter(t => t !== other && t !== m && t.sleeping).length);
      closeTab(m);
      closeTab(other);
      selectTab(keep);
    }
  } catch (e) {
    await log("ERROR media " + e);
  }
  try {
    // Screenshots of the newer UI, for looking at.
    let site = Services.env.get("COLDFOX_TESTSITE");
    let st = tabs.find(t => t.prefs) || openSettings();
    selectTab(st);
    await wait(800);
    let items = [...document.querySelectorAll("#prefs .pnavitem")];
    for (let i = 0; i < items.length; i++) {
      items[i].click();
      await wait(400);
      await snap("30-settings-" + i + "-" + items[i].textContent.trim().replace(/[^a-z0-9]+/gi, "_").slice(0, 20));
    }
    let t = newTab(site + "popup.html");
    await wait(3500);
    renderPopups();
    popupMenu();
    await wait(400);
    await snap("31-popup-menu");
    closeMenu();
    closeTab(t);
    ColdFoxDownloads.open();
    await wait(500);
    await snap("32-downloads-panel");
    ColdFoxDownloads.close();
    let tp = newTab(site + "links.html");
    await wait(2500);
    {
      let info = Cc["@mozilla.org/login-manager/loginInfo;1"].createInstance(Ci.nsILoginInfo);
      info.init("http://example.com", "http://example.com", null, "anna", "x", "u", "p");
      ColdFoxPasswords.ask(tp.browser, info, null, false);
    }
    await wait(400);
    await snap("33-password-bar");
    ColdFoxPasswords.hide();
    ColdFoxDevTools.open(tp);
    await wait(1200);
    await snap("34-devtools");
    ColdFoxDevTools.toggle();
    ColdFoxAgent.paintButton?.();
    closeTab(tp);
  } catch (e) {
    await log("ERROR shots " + e + "\n" + e.stack);
  }
  await log("autotest finished");
  Services.startup.quit(Ci.nsIAppStartup.eForceQuit);
}

window.addEventListener("DOMContentLoaded", () => {
  let dir = Services.env.get("COLDFOX_AUTOTEST");
  if (dir) {
    autotest(dir);
  }
}, { once: true });

// ---------- memory benchmark (only when COLDFOX_BENCH=<dir> is set) ----------
async function bench(dir) {
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const mark = name => IOUtils.writeUTF8(PathUtils.join(dir, "marks.txt"), name + "\n", { mode: "appendOrCreate" });
  const urls = [
    "https://en.wikipedia.org/wiki/Firefox", "https://en.wikipedia.org/wiki/Rust_(programming_language)",
    "https://en.wikipedia.org/wiki/Winter", "https://en.wikipedia.org/wiki/Fox", "https://developer.mozilla.org/en-US/docs/Web/JavaScript",
    "https://developer.mozilla.org/en-US/docs/Web/CSS", "https://news.ycombinator.com/", "https://example.com/", "https://example.org/",
    "https://duckduckgo.com/", "https://www.python.org/", "https://www.rust-lang.org/", "https://github.com/mozilla/gecko-dev",
    "https://www.bbc.com/news", "https://www.npmjs.com/", "https://archive.org/", "https://stackoverflow.com/questions",
    "https://www.wikipedia.org/", "https://lite.cnn.com/", "https://www.reddit.com/r/programming/",
  ];
  await wait(10000);
  await mark("idle");
  await wait(4000);
  let profiling = false;
  try {
    profiling = true;
  } catch (e) {
    await IOUtils.writeUTF8(PathUtils.join(dir, "profile-error.txt"), String(e));
  }
  for (let u of urls) {
    let t = newTab(u);
    await wait(300);
  }
  selectTab(tabs[0]);
  await wait(25000);
  await mark("awake");
  if (profiling) {
    try {
      let tsnap = async () => {
        let info = await ChromeUtils.requestProcInfo();
        let m = new Map();
        let add = (pi, label) => pi.threads.forEach(t => m.set(label + ":" + pi.pid + ":" + t.tid, { name: label + " " + t.name, ns: t.cpuTime }));
        add(info, "parent");
        info.children.forEach(c => add(c, c.type));
        return m;
      };
      let t0 = await tsnap();
      Services.profiler.StartProfiler(20000000, 1, ["js", "stackwalk"], ["GeckoMain"]);
      await wait(10000);
      let t1 = await tsnap();
      await IOUtils.writeUTF8(PathUtils.join(dir, "threads-awake.txt"), [...t1].map(([k, t]) => ({ name: t.name, ms: Math.round((t.ns - (t0.get(k)?.ns || t.ns)) / 1e6) })).filter(r => r.ms > 0).sort((x, y) => y.ms - x.ms).slice(0, 25).map(r => r.ms + " ms / 10 s  " + r.name).join("\n"));
      let prof = await Services.profiler.getProfileDataAsync();
      Services.profiler.StopProfiler();
      let strs = prof.shared?.stringArray;
      let out = [];
      for (let th of prof.threads) {
        if (!/GeckoMain/.test(th.name) || th.processType !== "default") {
          continue;
        }
        let st = th.stringTable;
        let self = new Map(), incl = new Map();
        let sS = th.samples.schema, tS = th.stackTable.schema, fS = th.frameTable.schema;
        let frameName = fr => String(st[th.frameTable.data[fr][fS.location]]).replace(/file:\/\/\/[^ )]*\//g, "").slice(0, 110);
        let n = th.samples.data.length;
        for (let row of th.samples.data) {
          let stack = row[sS.stack];
          if (stack == null) {
            continue;
          }
          let k = frameName(th.stackTable.data[stack][tS.frame]);
          self.set(k, (self.get(k) || 0) + 1);
          let seen = new Set();
          for (let sx = stack; sx != null; sx = th.stackTable.data[sx][tS.prefix]) {
            let fk = frameName(th.stackTable.data[sx][tS.frame]);
            if (!seen.has(fk)) {
              seen.add(fk);
              incl.set(fk, (incl.get(fk) || 0) + 1);
            }
          }
        }
        let fmt = m => [...m].sort((x, y) => y[1] - x[1]).slice(0, 600).map(([k, v]) => v + "  " + k).join("\n");
        out.push("thread " + th.name + " samples=" + n + "\n--- self\n" + fmt(self) + "\n--- inclusive\n" + fmt(incl));
      }
      await IOUtils.writeUTF8(PathUtils.join(dir, "profile.txt"), out.join("\n\n"));
    } catch (e) {
      await IOUtils.writeUTF8(PathUtils.join(dir, "profile-error.txt"), String(e) + "\n" + e.stack);
    }
  }
  await wait(8000);
  for (let t of tabs) {
    t.lastActive = 0;
  }
  sleepSweep();
  await wait(15000);
  await mark("asleep");
  {
    // Which threads of the main process use CPU while every tab sleeps?
    let snap = async () => {
      let info = await ChromeUtils.requestProcInfo();
      return new Map(info.threads.map(t => [t.tid, { name: t.name, ns: t.cpuTime }]));
    };
    let a0 = await snap();
    await wait(10000);
    let a1 = await snap();
    let rows = [...a1].map(([tid, t]) => ({ name: t.name, ms: Math.round((t.ns - (a0.get(tid)?.ns || t.ns)) / 1e6) })).filter(r => r.ms > 0).sort((x, y) => y.ms - x.ms).slice(0, 12);
    await IOUtils.writeUTF8(PathUtils.join(dir, "threads.txt"), rows.map(r => r.ms + " ms / 10 s  " + r.name).join("\n"));
  }
  await wait(6000);
  // What is the main process spending memory on?
  let sums = new Map();
  await new Promise(res => Cc["@mozilla.org/memory-reporter-manager;1"].getService(Ci.nsIMemoryReporterManager).getReports(
    { callback(proc, path, kind, units, amount) {
      if (proc === "" || /^Main/.test(proc)) {
        let key = path.split("/").slice(0, 3).join("/").replace(/\(.*$/, "");
        sums.set(key, (sums.get(key) || 0) + amount);
      }
    } }, null, { callback: res }, null, false));
  let top = [...sums].filter(([k]) => k.startsWith("explicit/")).sort((a, b) => b[1] - a[1]).slice(0, 25).map(([k, v]) => Math.round(v / 1048576) + " MB  " + k);
  await IOUtils.writeUTF8(PathUtils.join(dir, "parent-top.txt"), top.join("\n"));
  Services.obs.notifyObservers(null, "memory-pressure", "heap-minimize");
  await wait(8000);
  await mark("minimized");
  await wait(6000);
  for (let t of [...tabs]) {
    closeTab(t);
  }
  await wait(8000);
  await mark("home");
  await wait(6000);
  await mark("done");
  Services.startup.quit(Ci.nsIAppStartup.eForceQuit);
}

window.addEventListener("DOMContentLoaded", () => {
  let dir = Services.env.get("COLDFOX_BENCH");
  if (dir) {
    bench(dir);
  }
}, { once: true });

/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

// When a page's process dies, its tab keeps the address, the title and the back and
// forward list, and says what happened until you reload it. It is a sleeping tab that
// does not wake by itself (a page that crashes its process would do it again at once).
// Nothing is reported anywhere: Cold Fox is built without a crash reporter.

var ColdFoxCrash = {
  shown: "",

  init() {
    // The second one: the program's files were replaced while it was running.
    window.addEventListener("oop-browser-crashed", e => this.crashed(e, false), true);
    window.addEventListener("oop-browser-buildid-mismatch", e => this.crashed(e, true), true);
    $("crash-reload").addEventListener("click", () => selected?.crashed && this.reload(selected));
    $("crash-close").addEventListener("click", () => selected?.crashed && closeTab(selected));
  },

  crashed(event, updated) {
    // A frame from another site has a process of its own; the page around it is still there.
    let browser = event.target;
    let tab = event.isTopFrame && tabs.find(t => t.browser === browser);
    if (!tab) {
      return;
    }
    let onScreen = tab === selected;
    let hadFocus = document.activeElement === browser;
    if (ColdFoxFullscreen.browser === browser) {
      ColdFoxFullscreen.leave();
    }
    if (globalThis.ColdFoxScreenshot?.browser === browser) {
      ColdFoxScreenshot.close(); // its panel would lie over what there is to say
    }
    tab.saved = saveForWake(tab);
    tab.title = browser.contentTitle || tab.title;
    browser.remove();
    Object.assign(tab, { browser: null, media: null, sleeping: true, crashed: updated ? "updated" : "crashed", loading: false, tlsError: null });
    tab.node.toggleAttribute("crashed", true);
    if (onScreen) {
      closeMenu(); // its entries were about the page
      $("formpopup").hidePopup();
      $("findbar").hidden = true;
    }
    refresh();
    if (onScreen && hadFocus) {
      $("crash-reload").focus();
    }
  },

  reload(tab) {
    load(tab, tab.url);
    refresh();
    if (tab === selected) {
      tab.browser?.focus();
    }
  },

  render() {
    let tab = selected?.crashed ? selected : null;
    $("crashpage").hidden = !tab;
    let key = tab ? tab.id + " " + tab.url : "";
    if (key === this.shown) {
      return;
    }
    this.shown = key;
    if (!tab) {
      return;
    }
    let updated = tab.crashed === "updated";
    $("crash-title").textContent = updated ? "Cold Fox was updated" : "This tab crashed";
    $("crash-url").textContent = shownUrl(ColdFoxReader.pageUrl(tab.url));
    $("crash-text").textContent = updated
      ? "The new version is in place. Close Cold Fox and open it again to keep browsing."
      : "The process showing this page stopped working. Your other tabs are fine. Nothing about it is sent anywhere.";
    $("crash-reload").hidden = updated;
  },
};

// A script that never ends. The engine says so once you click or type on the page and it
// does not answer (about ten seconds later), and again every few seconds while it lasts.
const HANG_WAIT_MS = 10000; // how long "Wait" hides the bar

var ColdFoxHang = {
  reports: new Map(), // nsIHangReport -> the bar stays hidden until this time
  found: null,

  init() {
    const observer = (subject, topic) => {
      let report = subject.QueryInterface(Ci.nsIHangReport);
      if (topic === "clear-hang-report") {
        this.reports.delete(report);
      } else if (!this.reports.has(report)) {
        this.reports.set(report, 0);
      }
      this.render();
    };
    Services.obs.addObserver(observer, "process-hang-report");
    Services.obs.addObserver(observer, "clear-hang-report");
    window.addEventListener("unload", () => {
      Services.obs.removeObserver(observer, "process-hang-report");
      Services.obs.removeObserver(observer, "clear-hang-report");
      tabs.forEach(t => this.closing(t)); // or the script runs on with no window to stop it
    }, { once: true });
    $("hang-stop").addEventListener("click", () => this.stop());
    $("hang-wait").addEventListener("click", () => this.wait());
  },

  // The engine's two questions. A process is shared by the tabs of one site, so a script
  // that runs in one of them holds up all of them.
  runs(report, tab) {
    try {
      return !!tab.browser && report.scriptBrowser === tab.browser;
    } catch (e) {
      return false; // the process or the page is already gone
    }
  },

  holds(report, tab) {
    try {
      return !!tab?.browser && report.isReportForBrowserOrChildren(tab.browser.frameLoader);
    } catch (e) {
      return false;
    }
  },

  // What holds up the selected tab: its own script, or one of another page in its process.
  find() {
    let other = null;
    for (let [report, until] of this.reports) {
      if (this.holds(report, selected)) {
        let found = { report, until, tab: tabs.find(t => this.runs(report, t)) };
        if (found.tab === selected) {
          return found;
        }
        other ||= found;
      }
    }
    return other;
  },

  render() {
    let found = this.find();
    let show = !!found && Date.now() >= found.until;
    let bar = $("hangbar");
    this.found = show ? found : null;
    if (!show) {
      if (!bar.hidden) {
        globalThis.ColdFoxA11y?.closing(bar);
        bar.hidden = true;
      }
      return;
    }
    let text = found.report.addonId ? tr("An extension on this page is not responding.")
      : found.tab === selected ? tr("This page is not responding.")
        : found.tab ? tr("\u201c{title}\u201d is not responding and holds up this tab.", { title: found.tab.title })
          : tr("A page in another window is not responding and holds up this tab.");
    let news = bar.hidden || $("hang-text").textContent !== text;
    bar.hidden = false;
    if (news) {
      $("hang-text").textContent = text;
      globalThis.ColdFoxA11y?.announce(tr("{question} Press F6 to answer.", { question: text }));
    }
  },

  stop() {
    let report = this.found?.report;
    if (!report) {
      return;
    }
    this.reports.delete(report);
    try {
      report.terminateScript();
      showToast("Stopping the script. It can take a few seconds.");
    } catch (e) {
      console.error(e);
    }
    this.render();
  },

  wait() {
    if (this.found) {
      this.reports.set(this.found.report, Date.now() + HANG_WAIT_MS);
      this.render();
    }
  },

  // The tab's page is about to go (closed, put to sleep): a script of its own is stopped, or
  // it would keep other tabs of the same process waiting with nothing left to click.
  closing(tab) {
    for (let report of [...this.reports.keys()]) {
      if (this.runs(report, tab)) {
        this.reports.delete(report);
        try {
          report.terminateScript();
        } catch (e) {
          console.error(e);
        }
      }
    }
  },
};

window.addEventListener("DOMContentLoaded", () => {
  ColdFoxCrash.init();
  ColdFoxHang.init();
}, { once: true });

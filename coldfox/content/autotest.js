/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

// Headless self test, only when COLDFOX_AUTOTEST=<dir> is set (see autotest.ps1).
// main.js loads this file into the main window and calls autotest(dir).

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
          await ExtManager.installFromFile(PathUtils.join(dir, "memory-hog.xpi"), yes);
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
        // Save page and printing, both into the test download folder.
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
          // Ctrl+P: the print panel, saving to PDF. Nothing is ever sent to a printer: "Save"
          // is pressed only once the panel shows PDF as the destination.
          Services.prefs.setStringPref("print_printer", "Mozilla Save to PDF");
          ColdFoxPrint.print();
          await wait(5000);
          let panel = ColdFoxPrint.boxes.get(t.browser)?.manager._topDialog?.frameContentWindow;
          let pdf = PathUtils.join(dlDir, "printed.pdf");
          let destination = panel?.PrintEventHandler.settings?.printerName;
          if (destination === "Mozilla Save to PDF") {
            panel.pickFileName = async () => pdf; // in place of the Save As window
            panel.document.dispatchEvent(new panel.CustomEvent("print"));
            await wait(5000);
          }
          let saved = await IOUtils.exists(pdf);
          let head = saved ? new TextDecoder().decode(await IOUtils.read(pdf, { maxBytes: 5 })) : "";
          await log("print: panel=" + !!panel + " destination=" + destination + " size=" + (saved ? (await IOUtils.stat(pdf)).size : 0) + " head=" + head + " closed=" + !ColdFoxPrint.has(t.browser) + " urlAfter=" + selected?.browser?.currentURI?.spec);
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

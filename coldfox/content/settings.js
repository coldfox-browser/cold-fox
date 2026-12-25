/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

// Cold Fox settings. The same pages are used as the first-run setup and as the
// Settings screen. Every choice is applied (and saved) immediately.

const SettingsPrefs = {
  language: ["coldfox.language", ""],
  theme: ["coldfox.theme", "auto"],
  layout: ["coldfox.layout", "left"],
  density: ["coldfox.density", "comfortable"],
  sidebarWidth: ["coldfox.sidebar.width", 232],
  sidebarCollapsed: ["coldfox.sidebar.collapsed", false],
  // extension sidebar (see extsidebar.js): width, the one open now and the one used last
  extSidebarWidth: ["coldfox.extsidebar.width", 340],
  extSidebar: ["coldfox.extsidebar.open", ""],
  extSidebarLast: ["coldfox.extsidebar.last", ""],
  textSize: ["coldfox.textsize", 100],
  zoom: ["coldfox.zoom.default", 100],
  sleep: ["coldfox.sleep.minutes", 0],
  maxAwake: ["coldfox.sleep.maxAwake", 0],
  startup: ["coldfox.startup", "newtab"],
  homepage: ["coldfox.homepage", "https://duckduckgo.com/"],
  tracking: ["coldfox.tracking", "standard"],
  gpc: ["coldfox.gpc", true],
  adblock: ["coldfox.adblock", true],
  sounds: ["coldfox.sounds", "low"],
  clearOnExit: ["coldfox.clearOnExit", false],
};

function getSetting(name) {
  let [pref, def] = SettingsPrefs[name];
  switch (typeof def) {
    case "number":
      return Services.prefs.getIntPref(pref, def);
    case "boolean":
      return Services.prefs.getBoolPref(pref, def);
    default:
      return Services.prefs.getStringPref(pref, def);
  }
}

// An emptied home page field means the default one, not a blank tab.
function homePage() {
  return getSetting("homepage").trim() || SettingsPrefs.homepage[1];
}

// The home page as an address, read like the address bar does; a file path stays one.
async function homeAddress() {
  let page = homePage();
  return /^([a-z]:|\\)/i.test(page) ? page : resolveInput(page);
}

function setSetting(name, value) {
  let [pref, def] = SettingsPrefs[name];
  if (name === "homepage") {
    value = value.trim() || def;
  }
  switch (typeof def) {
    case "number":
      Services.prefs.setIntPref(pref, value);
      break;
    case "boolean":
      Services.prefs.setBoolPref(pref, value);
      break;
    default:
      Services.prefs.setStringPref(pref, value);
  }
  applySettings();
}

function applyScheme(browser) {
  let theme = getSetting("theme");
  try {
    browser.browsingContext.top.prefersColorSchemeOverride = theme === "dark" ? "dark" : theme === "light" ? "light" : "none";
  } catch (e) {
    // browser not attached yet
  }
}

// Pushes our settings into the look of the window and into Gecko's own prefs.
function applySettings() {
  let root = document.documentElement;
  root.setAttribute("data-theme", getSetting("theme"));
  root.setAttribute("data-layout", getSetting("layout"));
  root.setAttribute("data-density", getSetting("density"));
  root.style.fontSize = (14 * getSetting("textSize")) / 100 + "px";
  root.style.setProperty("--ts", String(getSetting("textSize") / 100));
  // some tests run the settings without the window around them
  if (typeof paintSidebar === "function") {
    paintSidebar();
  }

  // Pages follow our theme too (set per tab, so it also holds after a tab wakes up).
  if (typeof tabs !== "undefined") {
    for (let t of tabs) {
      if (t.browser) {
        applyScheme(t.browser);
      }
    }
  }

  let sidebarPage = globalThis.ColdFoxExtSidebar?.shown?.browser;
  if (sidebarPage) {
    applyScheme(sidebarPage);
  }

  let level = getSetting("tracking");
  let p = Services.prefs;
  p.setBoolPref("privacy.trackingprotection.enabled", level !== "off");
  p.setBoolPref("privacy.trackingprotection.fingerprinting.enabled", level !== "off");
  p.setBoolPref("privacy.trackingprotection.cryptomining.enabled", level !== "off");
  // 0 = accept all, 4 = block cross-site trackers, 5 = total cookie protection.
  // Private windows read their own two prefs: the chosen level holds there as well.
  let cookies = level === "strict" ? 5 : level === "off" ? 0 : 4;
  p.setBoolPref("privacy.trackingprotection.pbmode.enabled", level !== "off");
  p.setIntPref("network.cookie.cookieBehavior", cookies);
  p.setIntPref("network.cookie.cookieBehavior.pbmode", cookies);
  p.setBoolPref("privacy.globalprivacycontrol.enabled", getSetting("gpc"));
  p.setBoolPref("privacy.donottrackheader.enabled", getSetting("gpc"));
}

// ---------- small UI builders ----------
function sHeading(title, text) {
  return [el("h1", { text: title }), el("p", { text })];
}

function sGroup(title) {
  return el("div", { class: "group", text: title });
}

function sChoices(items, current, onPick) {
  let box = el("div", { class: "choices" });
  // Remember the pick right away: some settings (like the search engine) are
  // saved asynchronously, and reading them back would still show the old one.
  let chosen = current();
  const paint = () => box.querySelectorAll(".choice").forEach((c, i) => {
    c.toggleAttribute("selected", items[i].value === chosen);
    c.setAttribute("aria-pressed", String(items[i].value === chosen));
  });
  for (let it of items) {
    let b = el("button", { class: "choice", type: "button" },
      el("div", {}, el("b", { text: it.label }), el("span", { text: it.hint || "" })));
    b.addEventListener("click", () => {
      chosen = it.value;
      paint();
      Promise.resolve(onPick(it.value)).catch(console.error);
    });
    box.append(b);
  }
  paint();
  return box;
}

function sToggle(label, hint, current, onChange) {
  let b = el("button", { class: "choice toggle", type: "button", role: "switch" },
    el("div", {}, el("b", { text: label }), el("span", { text: hint })),
    el("i", { class: "switch" }));
  const paint = () => {
    b.toggleAttribute("selected", current());
    b.setAttribute("aria-checked", String(current()));
  };
  b.addEventListener("click", () => {
    onChange(!current());
    paint();
  });
  paint();
  return b;
}

function sButton(label, onClick, cls = "") {
  let b = el("button", { class: "action " + cls, type: "button", text: label });
  b.addEventListener("click", onClick);
  return b;
}

function sInput(placeholder, value = "") {
  let i = el("input", { type: "text", class: "field", placeholder, "aria-label": placeholder, spellcheck: "false" });
  i.value = value;
  return i;
}

// ---------- pages ----------
async function buildPages() {
  let engines = [];
  try {
    await SearchService.init();
    engines = await SearchService.getVisibleEngines();
  } catch (e) {
    console.error(e);
  }
  let importSources = [];
  try {
    importSources = await ColdFoxImport.detect();
  } catch (e) {
    console.error(e);
  }

  const welcome = () => [...sHeading("Welcome to Cold Fox", "Light on memory, quick to start. Leave tracks in snow, not on the web. A few quick choices and you are browsing. You can change all of this later in Settings."),
    sGroup("Language"),
    sChoices([{ value: "", label: "Follow Windows" }, ...ColdFoxL10n.LANGUAGES.map(([value, label]) => ({ value, label }))],
      () => getSetting("language"), v => setSetting("language", v))];

  const look = () => [...sHeading("Pick a look", "Ice blue, in the dark or the light. Auto follows your system."),
    sChoices([
      { value: "auto", label: "Auto", hint: "Follow the system" },
      { value: "dark", label: "Dark", hint: "Deep navy with ice-blue accents" },
      { value: "light", label: "Light", hint: "Frost white with a steady blue" },
      { value: "glass", label: "Liquid glass", hint: "Apple-style frosted glass, rounded widgets. Follows system light or dark" },
    ], () => getSetting("theme"), v => setSetting("theme", v)),
    sGroup("Sounds"),
    sChoices([
      { value: "off", label: "Off", hint: "Silent" },
      { value: "low", label: "Quiet", hint: "Soft clicks and chimes" },
      { value: "normal", label: "Normal", hint: "A bit louder" },
    ], () => getSetting("sounds"), v => { setSetting("sounds", v); sfx("done"); })];

  const layout = () => [...sHeading("Layout", "Where your tabs live and how roomy everything feels."),
    sGroup("Tabs"),
    sChoices([
      { value: "left", label: "Side", hint: "A vertical list on the left" },
      { value: "top", label: "Top", hint: "A strip across the top" },
    ], () => getSetting("layout"), v => setSetting("layout", v)),
    sGroup("Spacing"),
    sChoices([
      { value: "comfortable", label: "Comfortable", hint: "More breathing room" },
      { value: "compact", label: "Compact", hint: "Fit more on screen" },
    ], () => getSetting("density"), v => setSetting("density", v)),
    sGroup("Text size"),
    sChoices([
      { value: 90, label: "Small", hint: "90%" },
      { value: 100, label: "Normal", hint: "100%" },
      { value: 115, label: "Large", hint: "115%" },
      { value: 130, label: "Extra large", hint: "130%" },
    ], () => getSetting("textSize"), v => setSetting("textSize", v))];

  const sleepPage = () => [...sHeading("Sleeping tabs", "Off unless you want it: tabs you are not using can fall asleep to free memory. Click one to wake it."),
    sGroup("Fall asleep after"),
    sChoices([
      { value: 0, label: "Never", hint: "Tabs stay loaded" },
      { value: 30, label: "30 minutes", hint: "Gentle" },
      { value: 10, label: "10 minutes", hint: "Balanced" },
      { value: 3, label: "3 minutes", hint: "Lightest on memory" },
    ], () => getSetting("sleep"), v => setSetting("sleep", v)),
    sGroup("Tabs kept awake at once"),
    sChoices([
      { value: 0, label: "No limit", hint: "Keep everything awake" },
      { value: 15, label: "15 tabs", hint: "Generous" },
      { value: 8, label: "8 tabs", hint: "Balanced" },
      { value: 5, label: "5 tabs", hint: "Lightest on memory" },
    ], () => getSetting("maxAwake"), v => setSetting("maxAwake", v))];

  const search = () => {
    let status = el("p", { class: "status" });
    let name = sInput("Name, for example Ecosia");
    let url = sInput("Address with %s where your search goes");
    const engineList = () => engines.length
      ? sChoices(engines.map(e => ({ value: e.name, label: e.name })), () => SearchService.defaultEngine?.name, v => {
        SearchService.setDefault(SearchService.getEngineByName(v), 0);
      })
      : el("p", { text: "No search engines are available right now." });
    let list = engineList();
    let add = sButton("Add engine", async () => {
      try {
        if (!name.value.trim() || !/^https?:\/\/.+%s/.test(url.value.trim())) {
          status.textContent = "Enter a name and a web address (https://...) that contains %s.";
          return;
        }
        let engine = await SearchService.addUserEngine({ name: name.value.trim(), url: url.value.trim().replace("%s", "{searchTerms}") });
        await SearchService.setDefault(engine, 0);
        engines = await SearchService.getVisibleEngines();
        let fresh = engineList();
        list.replaceWith(fresh);
        list = fresh;
        status.textContent = tr("{name} added and set as default.", { name: name.value.trim() });
        name.value = "";
        url.value = "";
      } catch (e) {
        status.textContent = tr("Could not add the engine: {error}", { error: e.message });
      }
    });
    return [...sHeading("Search engine", "Used when you type something that is not an address."),
      list, sGroup("Add your own"), name, url, add, status];
  };

  const startup = () => {
    let home = sInput("https://example.com", getSetting("homepage"));
    home.addEventListener("change", () => {
      setSetting("homepage", home.value);
      home.value = getSetting("homepage");
    });
    const cityRow = () => {
      let input = sInput("Your city, for example Warsaw", Home.place()?.name || "");
      let status = el("p", { class: "status", text: Home.place() ? tr("Showing weather for {place}.", { place: Home.place().name }) : "No city set yet." });
      let save = sButton("Save city", async () => {
        status.textContent = tr("Looking up {place}...", { place: input.value });
        status.textContent = await Home.setCity(input.value);
      }, "primary");
      input.addEventListener("keydown", e => e.key === "Enter" && save.click());
      return [input, el("div", { class: "row" }, save, sButton("Forget city", () => {
        Home.clearCity();
        input.value = "";
        status.textContent = "City removed.";
      })), status];
    };
    return [...sHeading("On startup", "What you see when you open Cold Fox."),
      sChoices([
        { value: "newtab", label: "A new tab", hint: "The Cold Fox start page" },
        { value: "restore", label: "Where I left off", hint: "Reopen the tabs from last time" },
        { value: "home", label: "My home page", hint: "Open the address below" },
      ], () => getSetting("startup"), v => setSetting("startup", v)),
      sGroup("Home page"), home,
      sGroup("New tab page"),
      sToggle("Clock and greeting", "A big clock at the top", () => Home.on("clock"), v => Services.prefs.setBoolPref("coldfox.home.clock", v)),
      sToggle("Search box", "Search or type an address", () => Home.on("search"), v => Services.prefs.setBoolPref("coldfox.home.search", v)),
      sToggle("Quick links", "Your bookmarks and most recent sites", () => Home.on("links"), v => Services.prefs.setBoolPref("coldfox.home.links", v)),
      sToggle("Calendar", "This month at a glance", () => Home.on("calendar"), v => Services.prefs.setBoolPref("coldfox.home.calendar", v)),
      sGroup("Weather city"), ...cityRow(),
      sToggle("Browser stats", "Ads blocked, memory in use, sleeping tabs", () => Home.on("stats"), v => Services.prefs.setBoolPref("coldfox.home.stats", v)),
      sToggle("Weather", "open-meteo.com gets the city name you type, then the coordinates of that city", () => Home.on("weather"), v => Services.prefs.setBoolPref("coldfox.home.weather", v)),
      sToggle("Notes", "A small notepad stored on this computer", () => Home.on("notes"), v => Services.prefs.setBoolPref("coldfox.home.notes", v))];
  };

  const privacy = () => [...sHeading("Privacy", "Cold Fox sends nothing about you to us. These settings control what websites can do."),
    sChoices([
      { value: "standard", label: "Standard", hint: "Block trackers that follow you across sites" },
      { value: "strict", label: "Strict", hint: "Also isolate cookies per site. A few sites may break" },
      { value: "off", label: "Off", hint: "No tracking protection" },
    ], () => getSetting("tracking"), v => setSetting("tracking", v)),
    sToggle("Block ads and trackers", "Stops ad and tracking requests before they load. Pages load faster and use less memory", () => getSetting("adblock"), v => setSetting("adblock", v)),
    adblockUpdate(),
    sToggle("Tell websites not to track me", "Sends the Global Privacy Control and Do Not Track signals", () => getSetting("gpc"), v => setSetting("gpc", v)),
    sToggle("Clear cookies and site data on close", "Wiped the next time Cold Fox starts. Bookmarks and history stay", () => getSetting("clearOnExit"), v => setSetting("clearOnExit", v))];

  const adblockUpdate = () => {
    let status = el("p", { class: "status", text: tr("{n} filter rules active.", { n: AdBlock.ruleCount }) });
    return el("div", {}, sButton("Update filter lists", async () => {
      status.textContent = "Downloading lists...";
      try {
        let n = await AdBlock.update();
        status.textContent = tr("Done.") + " " + tr("{n} filter rules active.", { n });
      } catch (e) {
        status.textContent = tr("Update failed: {error}", { error: tr(e.message) });
      }
    }), status);
  };

  const extConfirm = (name, lines) => {
    let text = lines.length ? tr("This extension can:") + "\n\n\u2022 " + ColdFoxL10n.permissionLines(lines).join("\n\u2022 ") : tr("This extension asks for no special permissions.");
    return Promise.resolve(Services.prompt.confirm(window, tr("Add {name}?", { name }), text));
  };

  const extensionsPage = () => {
    let status = el("p", { class: "status" });
    let list = el("div", { class: "extlist" });
    const refreshList = async () => {
      let items = [];
      try {
        items = await ExtManager.list();
      } catch (e) {
        status.textContent = tr("Could not read extensions: {error}", { error: e.message });
      }
      if (!items.length) {
        list.replaceChildren(el("p", { class: "empty", text: "No extensions yet." }));
        return;
      }
      list.replaceChildren(...items.map(x => {
        let note = x.unsigned ? "Turned off: not signed by Mozilla" : x.pausedMB ? tr("Turned off: it used {mb} MB, over your limit", { mb: x.pausedMB }) : x.enabled ? tr("{mb} MB in use", { mb: x.mb }) : "Off";
        let row = el("div", { class: "extrow" },
          el("div", { class: "extinfo" }, el("b", { text: x.name + " " + x.version }), el("span", { text: note })));
        row.append(
          sButton(x.enabled ? "Turn off" : "Turn on", async () => {
            await ExtManager.setEnabled(x.id, !x.enabled);
            refreshList();
          }),
          sButton("Remove", async () => {
            if (Services.prompt.confirm(window, tr("Remove {name}?", { name: x.name }), tr("The extension and its data will be deleted."))) {
              await ExtManager.remove(x.id);
              refreshList();
            }
          }));
        return row;
      }));
    };
    const run = async p => {
      try {
        status.textContent = "Working...";
        let addon = await p;
        status.textContent = tr("{name} added.", { name: addon.name });
      } catch (e) {
        status.textContent = ColdFoxL10n.from(e.message, "Install failed (code {code}).");
      }
      refreshList();
    };
    let url = sInput("addons.mozilla.org address of the extension");
    let addBtn = sButton("Add from address", () => run(ExtManager.installFromUrl(url.value, extConfirm)), "primary");
    let fileBtn = sButton("Choose a file...", () => {
      let fp = Cc["@mozilla.org/filepicker;1"].createInstance(Ci.nsIFilePicker);
      fp.init(window.browsingContext, tr("Choose an extension"), Ci.nsIFilePicker.modeOpen);
      fp.appendFilter(tr("Extensions (*.xpi)"), "*.xpi");
      fp.open(r => {
        if (r === Ci.nsIFilePicker.returnOK) {
          run(ExtManager.installFromFile(fp.file.path, extConfirm));
        }
      });
    });
    refreshList();
    return [...sHeading("Extensions", "Add-ons from addons.mozilla.org. Each extension gets a memory limit; one that grows past it is switched off."),
      list, sGroup("Add an extension"), url, addBtn, fileBtn, status,
      sGroup("Memory limit per extension"),
      sChoices([
        { value: 50, label: "50 MB", hint: "Strict" },
        { value: 150, label: "150 MB", hint: "Balanced" },
        { value: 300, label: "300 MB", hint: "Relaxed" },
        { value: 0, label: "No limit", hint: "Never switch extensions off" },
      ], () => Services.prefs.getIntPref("coldfox.ext.limitMB", 150), v => {
        Services.prefs.setIntPref("coldfox.ext.limitMB", v);
        ExtManager.enforce().catch(console.error); // not only at the next minute's check
      }),
      el("p", { class: "status", text: "Some extensions need browser features Cold Fox does not provide yet (such as bookmarks, history or their own new tab page) and will only partly work." })];
  };

  const importPage = () => {
    let nodes = sHeading("Bring your things", "Import bookmarks and history from another browser on this PC. From Firefox-based browsers your cookies are copied too, so you stay signed in. Saved passwords are not copied.");
    if (!importSources.length) {
      return [...nodes, el("p", { class: "status", text: "No other browsers found. You can import later in Settings." })];
    }
    let status = el("p", { class: "status" });
    let box = el("div", { class: "choices" });
    for (let src of importSources) {
      let b = el("button", { class: "choice", type: "button" },
        el("div", {}, el("b", { text: src.label }), el("span", { text: "Bookmarks and history" })));
      b.addEventListener("click", async () => {
        status.textContent = tr("Importing from {browser}...", { browser: src.label });
        try {
          let r = await ColdFoxImport.run(src);
          status.textContent = tr("Imported {bookmarks} new bookmarks, {history} history entries and {cookies} cookies from {browser}.", { bookmarks: r.bookmarks, history: r.history, cookies: r.cookies, browser: src.label }) + (src.kind === "chromium" ? " " + tr("Sign-ins from Chromium browsers are encrypted and cannot be copied: sign in once here.") : "") + (r.errors.length ? " " + tr("Some data could not be read.") : "");
          renderBookmarks();
        } catch (e) {
          status.textContent = tr("Import failed: {error}", { error: e.message });
        }
      });
      box.append(b);
    }
    return [...nodes, box, status];
  };

  const defaultPage = () => {
    let status = el("p", { class: "status" });
    let paint = () => {
      status.textContent = ColdFoxDefault.isDefault() ? "Cold Fox is your default browser." : "Cold Fox is not your default browser yet.";
    };
    paint();
    if (!ColdFoxDefault.available) {
      return [...sHeading("Default browser", "Setting the default browser is only supported on Windows for now."), status];
    }
    return [...sHeading("Default browser", "Open links from other apps in Cold Fox. You finish the choice in Windows Settings."),
      sButton("Make Cold Fox the default", () => {
        try {
          ColdFoxDefault.register();
          ColdFoxDefault.openWindowsSettings();
          status.textContent = "Windows Settings is open. Set Cold Fox as your web browser there.";
        } catch (e) {
          status.textContent = tr("Could not register Cold Fox: {error}", { error: e.message });
        }
      }, "primary"),
      status,
      sButton("Check again", paint)];
  };

  const done = () => sHeading("You are all set", "Trackers are blocked by default and there is no telemetry. Enjoy the quiet.");

  return {
    setup: [welcome, look, layout, sleepPage, search, startup, privacy, importPage, defaultPage, done],
    settings: [look, layout, sleepPage, search, startup, privacy, extensionsPage, importPage, defaultPage],
  };
}

// mode: "setup" (first run, covers the window) or "settings" (opened later)
async function showSettings(mode) {
  const all = await buildPages();
  const pages = all[mode];
  let step = 0;
  const root = $("setup");
  root.setAttribute("data-mode", mode);
  root.hidden = false;
  // The setup covers the window: Tab and screen readers stay in it.
  $("app").inert = true;
  const close = () => {
    $("app").inert = false;
    // The setup card fades away and the browser underneath is revealed.
    root.classList.add("leaving");
    setTimeout(() => {
      root.hidden = true;
      root.classList.remove("leaving");
      $("urlbar").focus();
    }, 330);
  };
  const render = async () => {
    let nodes = pages[step]();
    $("setup-pages").replaceChildren(...nodes);
    let heading = $("setup-pages").querySelector("h1")?.textContent || "";
    // each group of choices is named by the line above it
    let title = heading;
    for (let node of $("setup-pages").children) {
      if (node.matches(".group")) {
        title = node.textContent;
      } else if (node.matches(".choices")) {
        node.setAttribute("role", "group");
        node.setAttribute("aria-label", title);
      } else if (node.matches(".status")) {
        node.setAttribute("role", "status");
      }
    }
    globalThis.ColdFoxA11y?.announce(tr("Step {step} of {total}", { step: step + 1, total: pages.length }) + ": " + tr(heading) + ". " + tr($("setup-pages").querySelector("p")?.textContent || ""));
    $("setup-pages").classList.remove("swap");
    void $("setup-pages").offsetWidth;
    $("setup-pages").classList.add("swap");
    $("setup-back").style.visibility = step || mode === "settings" ? "visible" : "hidden";
    $("setup-back").textContent = step ? "Back" : "Close";
    let last = step === pages.length - 1;
    $("setup-next").textContent = last ? (mode === "setup" ? "Start browsing" : "Done") : step === 0 && mode === "setup" ? "Get started" : "Next";
    $("setup-dots").replaceChildren(...pages.map((_, i) => {
      let d = el("i");
      d.toggleAttribute("on", i === step);
      return d;
    }));
    $("setup-card").scrollTop = 0;
  };
  // Back is hidden on the first page: the focus moves on to Next then.
  const keepInCard = async () => {
    await render();
    if (!$("setup-card").contains(document.activeElement) || !document.activeElement.getClientRects().length || getComputedStyle(document.activeElement).visibility === "hidden") {
      $("setup-next").focus();
    }
  };
  $("setup-back").onclick = () => {
    if (step) {
      step--;
      keepInCard();
    } else if (mode === "settings") {
      close();
    }
  };
  $("setup-next").onclick = () => {
    if (step < pages.length - 1) {
      step++;
      keepInCard();
      return;
    }
    if (mode === "setup") {
      Services.prefs.setBoolPref("coldfox.setup.done", true);
      // Thank-you page after the first setup (skipped in the headless self-test).
      if (!Services.env.exists("COLDFOX_AUTOTEST")) {
        setTimeout(() => newTab("https://coldfox.pages.dev/thanks"), 600);
      }
    }
    close();
  };
  await render();
  $("setup-next").focus();
}

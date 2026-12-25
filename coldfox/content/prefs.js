/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

// The real Settings page (a tab of its own): categories on the left, a search
// box, and one row per setting. The first-run wizard in settings.js is separate.

const Prefs = {
  category: "general",
  query: "",
  engines: [],
  importSources: [],
  syncers: [], // one per control: shows the value as it is now

  // A setting can be changed elsewhere (another window, the shield button, the start page):
  // the controls of an already built page are repainted from the real values.
  sync() {
    this.syncers.forEach(f => f());
  },

  // Also the engine list, which is read asynchronously.
  async refresh() {
    if (!$("prefs").firstChild) {
      return;
    }
    try {
      this.engines = await SearchService.getVisibleEngines();
    } catch (e) {
      console.error(e);
    }
    this.sync();
  },

  rows: 0, // for the ids of row titles

  CATEGORIES: [
    { id: "general", label: "General", icon: "\uE713" },
    { id: "appearance", label: "Appearance", icon: "\uE790" },
    { id: "newtab", label: "New tab page", icon: "\uE80F" },
    { id: "search", label: "Search", icon: "\uE721" },
    { id: "privacy", label: "Privacy & security", icon: "\uE72E" },
    { id: "tabs", label: "Tabs & memory", icon: "\uE7C4" },
    { id: "extensions", label: "Extensions", icon: "\uEA86" },
    { id: "import", label: "Import & data", icon: "\uE896" },
    { id: "agent", label: "AI agent", icon: "\uE99A" },
    { id: "about", label: "About Cold Fox", icon: "\uE946" },
  ],

  // ----- controls -----
  toggle(get, set) {
    let b = el("button", { class: "pswitch", type: "button", role: "switch" }, el("i"));
    const paint = () => {
      b.toggleAttribute("on", !!get());
      b.setAttribute("aria-checked", String(!!get()));
    };
    b.addEventListener("click", () => {
      set(!get());
      paint();
    });
    this.syncers.push(paint);
    paint();
    return b;
  },

  // items: a list, or a function for a list that can grow
  select(items, get, set) {
    let list = typeof items === "function" ? items : () => items;
    let box = el("div", { class: "pdd" });
    let current = get();
    let btn = el("button", { type: "button", "aria-haspopup": "listbox", "aria-expanded": "false" });
    const label = () => (list().find(x => String(x.value) === String(current)) || list()[0])?.label || "";
    btn.textContent = label();
    let menu = null;
    const close = () => {
      menu?.remove();
      menu = null;
      box.removeAttribute("open");
      btn.setAttribute("aria-expanded", "false");
      document.removeEventListener("mousedown", outside, true);
    };
    const outside = e => {
      if (!box.contains(e.target)) {
        close();
      }
    };
    // Arrows walk the list; Esc and Tab close it and leave the focus on the button.
    box.addEventListener("keydown", e => {
      if (!menu || e.ctrlKey || e.altKey) {
        return;
      }
      if (e.key === "Escape" || e.key === "Tab") {
        close();
        btn.focus();
      } else if (!ColdFoxA11y.arrows(menu, e.key)) {
        return;
      }
      if (e.key !== "Tab") {
        e.preventDefault();
        e.stopPropagation();
      }
    });
    btn.addEventListener("keydown", e => {
      if (!menu && !e.ctrlKey && !e.altKey && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
        e.preventDefault();
        btn.click();
      }
    });
    btn.addEventListener("click", () => {
      if (menu) {
        close();
        return;
      }
      menu = el("div", { class: "pdmenu", role: "listbox" }, ...list().map(it => {
        let on = String(it.value) === String(current);
        let o = el("button", { type: "button", role: "option", tabindex: "-1", "aria-selected": String(on), text: it.label });
        o.toggleAttribute("on", on);
        o.addEventListener("click", () => {
          current = it.value;
          btn.textContent = label();
          close();
          btn.focus();
          Promise.resolve(set(it.value)).catch(console.error);
        });
        return o;
      }));
      box.append(menu);
      box.setAttribute("open", "");
      btn.setAttribute("aria-expanded", "true");
      document.addEventListener("mousedown", outside, true);
      if (ColdFoxA11y.byKeyboard) {
        (menu.querySelector("[on]") || menu.firstChild).focus();
      }
    });
    box.append(btn);
    this.syncers.push(() => {
      current = get();
      btn.textContent = label();
    });
    return box;
  },

  radios(name, items, get, set) {
    let box = el("div", { class: "pradios" });
    for (let it of items) {
      let input = el("input", { type: "radio", name });
      input.checked = it.value === get();
      this.syncers.push(() => (input.checked = it.value === get()));
      input.addEventListener("change", () => {
        Promise.resolve(set(it.value)).catch(console.error);
      });
      box.append(el("label", {}, input, el("span", {}, el("b", { text: it.label }), it.hint ? el("em", { text: it.hint }) : "")));
    }
    return box;
  },

  pwList() {
    let page = ColdFoxPasswordPage.build();
    this.syncers.push(() => page.refresh().catch(console.error));
    page.refresh().catch(console.error);
    return page.node;
  },

  permList() {
    let box = el("div", { class: "pstack" });
    const draw = () => {
      let items = ColdFoxPermissions.list();
      let restore = ColdFoxA11y.keepFocus(box);
      box.replaceChildren(...items.map(p => {
        let remove = this.button("Remove", () => Services.perms.removePermission(p));
        remove.setAttribute("aria-label", tr("Remove {permission} answer for {site}", { permission: tr(ColdFoxPermissions.LABELS[p.type]), site: p.principal.originNoSuffix }));
        return el("div", { class: "pwrow" },
          el("span", { text: p.principal.originNoSuffix + "  \u2022  " + tr(ColdFoxPermissions.LABELS[p.type]) + ": " +
            (p.capability === Services.perms.DENY_ACTION ? tr("blocked") : tr("allowed")) +
            (p.expireType === Services.perms.EXPIRE_SESSION ? tr(" until Cold Fox closes") : "") }),
          remove);
      }));
      if (!items.length) {
        box.append(el("span", { class: "pstatus", text: "No site has a remembered permission." }));
      }
      restore();
    };
    draw();
    // Redraw when a site is answered or an entry is removed while Settings is open.
    if (!this.permWatch) {
      this.permWatch = () => this.permDraw();
      Services.obs.addObserver(this.permWatch, "perm-changed");
      window.addEventListener("unload", () => Services.obs.removeObserver(this.permWatch, "perm-changed"), { once: true });
    }
    this.permDraw = draw;
    return box;
  },

  // One box per installed dictionary. The last ticked one cannot be unticked.
  languageList() {
    let box = el("div", { class: "pradios" });
    const draw = () => {
      let installed = SpellCheck.installed();
      let setting = Services.prefs.getStringPref("coldfox.spell.languages", "");
      let active = activeDictionaries(installed, setting);
      let restore = ColdFoxA11y.keepFocus(box);
      box.replaceChildren(...installed.map(code => {
        let input = el("input", { type: "checkbox", "data-key": code });
        input.checked = active.includes(code);
        input.disabled = active.length === 1 && active[0] === code;
        input.addEventListener("change", () => {
          Services.prefs.setStringPref("coldfox.spell.languages", toggledLanguages(installed, setting, code));
          draw();
        });
        return el("label", {}, input, el("span", {}, el("b", { text: SpellCheck.name(code, ColdFoxL10n.locale) })));
      }));
      if (!installed.length) {
        box.append(el("span", { class: "pstatus", text: "No dictionaries found." }));
      }
      restore();
    };
    draw();
    return box;
  },

  button(label, onClick, cls = "") {
    let b = el("button", { class: "pbtn " + cls, type: "button", text: label });
    b.addEventListener("click", onClick);
    return b;
  },

  input(placeholder, value = "", width = 260) {
    let i = el("input", { type: "text", class: "pinput", placeholder, spellcheck: "false", style: "width:" + width + "px" });
    if (placeholder) {
      i.setAttribute("aria-label", placeholder);
    }
    i.value = value;
    return i;
  },

  // A row: title and description on the left, the control on the right. A row with
  // `wide` puts the control underneath (lists, long forms).
  row(title, desc, control, wide = false) {
    let id = "pref-" + ++this.rows;
    let r = el("div", { class: "prow" + (wide ? " wide" : "") },
      el("div", { class: "ptext" }, el("b", { id: id + "-title", text: title }), desc ? el("span", { id: id + "-desc", text: desc }) : ""),
      el("div", { class: "pctl" }, control || ""));
    this.name(control, id, title, desc);
    r.dataset.text = (title + " " + (desc || "") + " " + tr(title) + " " + tr(desc || "")).toLowerCase(); // search finds both
    return r;
  },

  // Screen readers name each control after its row; the text next to it is not a label.
  name(control, id, title, desc) {
    if (!control?.querySelectorAll) {
      return;
    }
    let all = [control, ...control.querySelectorAll("*")];
    for (let node of all) {
      let kind = node.getAttribute("role") === "switch" ? "switch"
        : node.matches(".pdd > button") ? "drop"
        : node.matches(".pradios") ? "group"
        : node.matches("input[type=text], button.pbtn") ? "other"
        : "";
      if (!kind || !title) {
        continue;
      }
      if (kind === "switch" || kind === "group") {
        node.setAttribute("aria-labelledby", id + "-title");
      } else if (kind === "drop") {
        // its own text is the value: "Theme, Dark"
        node.id = id + "-value";
        node.setAttribute("aria-labelledby", id + "-title " + node.id);
      } else if (node.localName === "input") {
        node.setAttribute("aria-label", title === "Make Cold Fox your default browser" ? title : node.getAttribute("aria-label") || node.placeholder || title);
      }
      if (kind === "group") {
        node.setAttribute("role", "group");
      }
      if (desc) {
        node.setAttribute("aria-describedby", id + "-desc");
      }
    }
  },

  section(title, ...rows) {
    return el("section", { class: "psection" }, el("h2", { text: title }), ...rows);
  },

  // ----- content of each category -----
  build() {
    const G = getSetting, S = setSetting;
    this.syncers = [];
    // a field that is being typed in is left alone
    const follow = (input, get) => this.syncers.push(() => {
      if (document.activeElement !== input) {
        input.value = get();
      }
    });
    const pref = (name, def) => ({
      get: () => Services.prefs.getBoolPref(name, def),
      set: v => Services.prefs.setBoolPref(name, v),
    });
    const home = pref => this.toggle(pref.get, pref.set);
    const cats = {};
    const { ColdFoxUpdates } = ChromeUtils.importESModule("resource:///modules/Updates.sys.mjs");
    const versions = () => el("span", { class: "pstatus", text: tr("Version {version} \u2022 Gecko {gecko}", { version: ColdFoxUpdates.version, gecko: Services.appinfo.version }) });

    // General
    let homepage = this.input("https://example.com", G("homepage"), 280);
    homepage.addEventListener("change", () => {
      S("homepage", homepage.value);
      homepage.value = G("homepage");
    });
    follow(homepage, () => G("homepage"));
    let defStatus = el("span", { class: "pstatus" });
    const paintDefault = () => {
      defStatus.textContent = ColdFoxDefault.available
        ? (ColdFoxDefault.isDefault() ? "Cold Fox is your default browser." : "Cold Fox is not your default browser.")
        : "Setting a default browser is only supported on Windows.";
    };
    paintDefault();
    this.syncers.push(paintDefault);
    cats.general = [
      this.section("Language",
        this.row("Interface language", "Changes at once in every open window.", this.select([
          { value: "", label: "Follow Windows" },
          ...ColdFoxL10n.LANGUAGES.map(([value, label]) => ({ value, label })),
        ], () => G("language"), v => S("language", v)))),
      this.section("Startup",
        this.row("When Cold Fox opens", "", this.select([
          { value: "newtab", label: "Show the start page" },
          { value: "restore", label: "Open my tabs from last time" },
          { value: "home", label: "Open my home page" },
        ], () => G("startup"), v => S("startup", v))),
        this.row("Home page", "The address used by the Home option above.", homepage)),
      this.section("Default browser",
        this.row("Make Cold Fox your default browser", "Links from other apps open here. You finish the choice in Windows Settings.",
          el("div", { class: "pstack" }, this.button("Make default", () => {
            try {
              ColdFoxDefault.register();
              ColdFoxDefault.openWindowsSettings();
              defStatus.textContent = "Windows Settings is open. Set Cold Fox as your web browser there.";
            } catch (e) {
              defStatus.textContent = tr("Could not register Cold Fox: {error}", { error: e.message });
            }
          }, "primary"), defStatus))),
      this.section("Spelling",
        this.row("Check spelling", "Underlines misspelled words in text boxes. Right-click one for suggestions.",
          this.toggle(() => Services.prefs.getIntPref("layout.spellcheckDefault", 1), v => Services.prefs.setIntPref("layout.spellcheckDefault", v ? 1 : 0))),
        this.row("Languages", "A word is accepted if any ticked language knows it.", this.languageList(), true),
        this.row("Add a language", "Put the two files of a Hunspell dictionary (for Polish: pl.aff and pl.dic) in this folder, then restart Cold Fox. Without a Polish dictionary, text that reads as Polish is not underlined.",
          this.button("Open folder", () => {
            let dir = SpellCheck.userFolder;
            if (!dir.exists()) {
              dir.create(Ci.nsIFile.DIRECTORY_TYPE, 0o755);
            }
            dir.launch();
          }))),
      this.section("About",
        this.row("Cold Fox", "A browser on the Gecko engine with its own interface. Leave tracks in snow, not on the web.", versions())),
    ];

    // Appearance
    let zoomStatus = el("span", { class: "pstatus" });
    const paintZoomed = () => {
      let n = SiteZoom.count;
      zoomStatus.textContent = n ? (n === 1 ? "1 site has its own zoom." : tr("{n} sites have their own zoom.", { n })) : "No site has its own zoom.";
    };
    paintZoomed();
    this.syncers.push(paintZoomed);
    cats.appearance = [
      this.section("Theme",
        this.row("Theme", "Auto follows Windows. Liquid glass is a frosted, Apple-style look.", this.select([
          { value: "auto", label: "Auto" },
          { value: "dark", label: "Dark" },
          { value: "light", label: "Light" },
          { value: "glass", label: "Liquid glass" },
        ], () => G("theme"), v => S("theme", v)))),
      this.section("Layout",
        this.row("Tab bar", "Where your tabs live.", this.select([
          { value: "left", label: "Side" },
          { value: "top", label: "Top" },
        ], () => G("layout"), v => S("layout", v))),
        this.row("Narrow tab list", "With the tab bar at the side: only a letter for each tab. Drag the edge of the list to change its width.",
          this.toggle(() => G("sidebarCollapsed"), v => S("sidebarCollapsed", v))),
        this.row("Spacing", "How roomy the window feels.", this.select([
          { value: "comfortable", label: "Comfortable" },
          { value: "compact", label: "Compact" },
        ], () => G("density"), v => S("density", v))),
        this.row("Text size", "Size of tab titles, the address bar and menus, not of web pages.", this.select([
          { value: 90, label: "Small (90%)" },
          { value: 100, label: "Normal (100%)" },
          { value: 115, label: "Large (115%)" },
          { value: 130, label: "Extra large (130%)" },
        ], () => G("textSize"), v => S("textSize", v)))),
      this.section("Page zoom",
        this.row("Default zoom", "For sites you have not zoomed yourself. Ctrl+0 goes back to it.", this.select(
          ZOOMS.map(z => ({ value: z, label: z + "%" })), () => G("zoom"), v => S("zoom", v))),
        this.row("Zoomed sites", "Each site keeps the zoom you chose for it. Private windows save nothing.", el("div", { class: "pstack" },
          this.button("Reset all sites", () => {
            SiteZoom.clear();
            paintZoomed();
          }), zoomStatus))),
      this.section("Sounds",
        this.row("Interface sounds", "Small sounds for buttons, menus, tabs and bookmarks.", this.select([
          { value: "off", label: "Off" },
          { value: "low", label: "Quiet" },
          { value: "normal", label: "Normal" },
        ], () => G("sounds"), v => { S("sounds", v); sfx("done"); }))),
    ];

    // New tab page
    let cityInput = this.input("Your city, for example Warsaw", Home.place()?.name || "", 240);
    let cityStatus = el("span", { class: "pstatus", text: Home.place() ? tr("Showing weather for {place}.", { place: Home.place().name }) : "No city set yet." });
    let shownCity = Home.place()?.name || "";
    this.syncers.push(() => {
      let name = Home.place()?.name || "";
      if (name !== shownCity && document.activeElement !== cityInput) {
        shownCity = name;
        if (cityInput.value !== name) { // or this page made the change and has said so
          cityInput.value = name;
          cityStatus.textContent = name ? tr("Showing weather for {place}.", { place: name }) : "No city set yet.";
        }
      }
    });
    const saveCity = async () => {
      cityStatus.textContent = tr("Looking up {place}...", { place: cityInput.value });
      cityStatus.textContent = await Home.setCity(cityInput.value);
    };
    cityInput.addEventListener("keydown", e => e.key === "Enter" && saveCity());
    const widget = (name, title, desc) => this.row(title, desc, home(pref("coldfox.home." + name, true)));
    cats.newtab = [
      this.section("Widgets",
        widget("clock", "Clock and greeting", "A big clock at the top."),
        widget("search", "Search box", "Search or type an address."),
        widget("links", "Quick links", "Your bookmarks and most recent sites."),
        widget("calendar", "Calendar", "This month at a glance."),
        widget("stats", "Browser stats", "Ads blocked, memory in use, sleeping tabs."),
        widget("weather", "Weather", "open-meteo.com gets the city name you type, then the coordinates of that city."),
        widget("notes", "Notes", "A small notepad stored on this computer.")),
      this.section("Weather city",
        this.row("City", "Type a city and press Enter.", el("div", { class: "pstack" }, cityInput,
          el("div", { class: "prow-inline" }, this.button("Save city", saveCity, "primary"), this.button("Forget city", () => {
            Home.clearCity();
            cityInput.value = "";
            cityStatus.textContent = "City removed.";
          })), cityStatus))),
    ];

    // Search
    let engineName = this.input("Name, for example Ecosia", "", 200);
    let engineUrl = this.input("Address with %s where your search goes", "", 280);
    let engineStatus = el("span", { class: "pstatus" });
    let engineSelect = this.engines.length
      ? this.select(() => this.engines.map(e => ({ value: e.name, label: e.name })), () => SearchService.defaultEngine?.name, v => SearchService.setDefault(SearchService.getEngineByName(v), 0))
      : el("span", { class: "pstatus", text: "No search engines available right now." });
    cats.search = [
      this.section("Search engine",
        this.row("Default search engine", "Used when you type something that is not an address.", engineSelect)),
      this.section("Add your own engine",
        this.row("Name", "", engineName),
        this.row("Address", "Use %s where the search words go, for example https://example.com/?q=%s.", engineUrl),
        this.row("", "", el("div", { class: "pstack" }, this.button("Add engine", async () => {
          try {
            if (!engineName.value.trim() || !/^https?:\/\/.+%s/.test(engineUrl.value.trim())) {
              engineStatus.textContent = "Enter a name and a web address (https://...) that contains %s.";
              return;
            }
            let engine = await SearchService.addUserEngine({ name: engineName.value.trim(), url: engineUrl.value.trim().replace("%s", "{searchTerms}") });
            await SearchService.setDefault(engine, 0);
            await this.refresh(); // the new engine joins the list above
            engineStatus.textContent = tr("{name} added and set as default.", { name: engineName.value.trim() });
            engineName.value = "";
            engineUrl.value = "";
          } catch (e) {
            engineStatus.textContent = tr("Could not add the engine: {error}", { error: e.message });
          }
        }, "primary"), engineStatus))),
    ];

    // Privacy & security
    const adSummary = () => tr("{n} filter rules active.", { n: AdBlock.ruleCount }) +
      (AdBlock.updated ? " " + tr("Lists updated {date}.", { date: new Date(AdBlock.updated).toLocaleDateString(ColdFoxL10n.locale, { dateStyle: "medium" }) }) : "");
    let adStatus = el("span", { class: "pstatus", text: adSummary() });
    this.syncers.push(() => {
      if (/^\d/.test(adStatus.textContent)) {
        adStatus.textContent = adSummary();
      }
    });
    cats.privacy = [
      this.section("Tracking protection",
        this.row("Protection level", "", this.radios("tracking", [
          { value: "standard", label: "Standard", hint: "Block trackers that follow you across sites." },
          { value: "strict", label: "Strict", hint: "Also isolate cookies per site. A few sites may break." },
          { value: "off", label: "Off", hint: "No tracking protection." },
        ], () => G("tracking"), v => S("tracking", v)), true),
        this.row("Tell websites not to track me", "Sends the Global Privacy Control and Do Not Track signals.", this.toggle(() => G("gpc"), v => S("gpc", v)))),
      this.section("Secure connections",
        this.row("HTTPS-only mode", "Always connect encrypted. When a site cannot, Cold Fox warns you and lets you decide whether to open it over plain http. Addresses of your own network are left alone.", this.toggle(() => Services.prefs.getBoolPref("dom.security.https_only_mode", false), v => Services.prefs.setBoolPref("dom.security.https_only_mode", v)))),
      this.section("Autoplay",
        this.row("Video and audio that start by themselves", "Pressing play always works. To let one site autoplay, click the icon left of its address.", this.select([
          { value: 1, label: "Block sound" },
          { value: 5, label: "Block video and sound" },
          { value: 0, label: "Allow" },
        ], () => Services.prefs.getIntPref("media.autoplay.default", 1), v => Services.prefs.setIntPref("media.autoplay.default", v)))),
      this.section("Ads",
        this.row("Block pop-ups", "Stops pages from opening new windows you did not ask for. You can allow one, or a whole site, from the icon in the toolbar.", this.toggle(() => Services.prefs.getBoolPref("dom.disable_open_during_load", false), v => Services.prefs.setBoolPref("dom.disable_open_during_load", v))),
        this.row("Block ads and trackers", "Stops ad and tracking requests before they load. Pages load faster and use less memory.", this.toggle(() => G("adblock"), v => S("adblock", v))),
        this.row("Filter lists", "EasyList and EasyPrivacy.", el("div", { class: "pstack" }, this.button("Update filter lists", async () => {
          adStatus.textContent = "Downloading lists...";
          try {
            await AdBlock.update();
            adStatus.textContent = tr("Done.") + " " + adSummary();
          } catch (e) {
            adStatus.textContent = tr("Update failed: {error}", { error: tr(e.message) });
          }
        }), adStatus))),
      this.section("Passwords",
        this.row("Offer to save passwords", "Cold Fox asks after you sign in, and fills the form next time. Passwords are stored encrypted on this computer.", this.toggle(() => Services.prefs.getBoolPref("signon.rememberSignons", true), v => Services.prefs.setBoolPref("signon.rememberSignons", v))),
        this.row("Saved passwords", "Showing, copying, changing and exporting ask for your Windows sign-in. Import and export use CSV files, as Chrome, Edge and Firefox do.", this.pwList(), true)),
      this.section("Site permissions",
        this.row("Remembered permissions", "Camera, microphone, location, notification and autoplay answers, and sites opened over plain http. Remove one to take it back.", this.permList(), true)),
      this.section("History and data",
        this.row("Clear cookies and site data when Cold Fox closes", "Done the next time Cold Fox starts. Bookmarks and history stay.", this.toggle(() => G("clearOnExit"), v => S("clearOnExit", v)))),
    ];

    // Tabs & memory
    cats.tabs = [
      this.section("Sleeping tabs",
        this.row("Put unused tabs to sleep after", "A sleeping tab frees its memory. Click it to wake it.", this.select([
          { value: 0, label: "Never" },
          { value: 30, label: "30 minutes" },
          { value: 10, label: "10 minutes" },
          { value: 3, label: "3 minutes" },
        ], () => G("sleep"), v => S("sleep", v))),
        this.row("Tabs kept awake at once", "The rest fall asleep, oldest first.", this.select([
          { value: 0, label: "No limit" },
          { value: 15, label: "15 tabs" },
          { value: 8, label: "8 tabs" },
          { value: 5, label: "5 tabs" },
        ], () => G("maxAwake"), v => S("maxAwake", v)))),
    ];

    // Extensions
    let extList = el("div", { class: "pextlist" });
    let extStatus = el("span", { class: "pstatus" });
    const refreshExt = async () => {
      let items = [];
      try {
        items = await ExtManager.list();
      } catch (e) {
        extStatus.textContent = tr("Could not read extensions: {error}", { error: e.message });
      }
      let restore = ColdFoxA11y.keepFocus(extList);
      extList.replaceChildren(...(items.length ? items.map(x => {
        let note = x.unsigned ? "Turned off: not signed by Mozilla" : x.pausedMB ? tr("Turned off: it used {mb} MB, over your limit", { mb: x.pausedMB }) : x.enabled ? tr("{mb} MB in use", { mb: x.mb }) : "Off";
        let toggle = this.button(x.enabled ? "Turn off" : "Turn on", async () => {
          await ExtManager.setEnabled(x.id, !x.enabled);
          refreshExt();
        });
        let remove = this.button("Remove", async () => {
          if (Services.prompt.confirm(window, tr("Remove {name}?", { name: x.name }), tr("The extension and its data will be deleted."))) {
            await ExtManager.remove(x.id);
            refreshExt();
          }
        });
        let buttons = [toggle, remove];
        if (x.update) {
          note = tr("Version {version} asks for more permissions", { version: x.update });
          buttons.unshift(this.button("Review update", async () => {
            await ExtManager.reviewUpdate(x.id, (name, lines) => Services.prompt.confirm(window, tr("Update {name}?", { name }),
              tr("The new version can also:") + "\n\n\u2022 " + lines.join("\n\u2022 ")));
            refreshExt();
          }, "primary"));
        }
        for (let b of buttons) {
          b.dataset.key = b.textContent + x.id;
          b.setAttribute("aria-label", tr(b.textContent) + " " + x.name);
        }
        return el("div", { class: "pext" },
          el("div", { class: "ptext" }, el("b", { text: x.name + " " + x.version }), el("span", { text: note })),
          ...buttons);
      }) : [el("p", { class: "pstatus", text: "No extensions yet." })]));
      restore();
    };
    this.syncers.push(() => refreshExt().catch(console.error));
    refreshExt();
    const extConfirm = (name, lines) => Promise.resolve(Services.prompt.confirm(window, tr("Add {name}?", { name }),
      lines.length ? tr("This extension can:") + "\n\n\u2022 " + ColdFoxL10n.permissionLines(lines).join("\n\u2022 ") : tr("This extension asks for no special permissions.")));
    const runExt = async p => {
      try {
        extStatus.textContent = "Working...";
        extStatus.textContent = tr("{name} added.", { name: (await p).name });
      } catch (e) {
        extStatus.textContent = ColdFoxL10n.from(e.message, "Install failed (code {code}).");
      }
      refreshExt();
    };
    let extUrl = this.input("addons.mozilla.org address of the extension", "", 300);
    cats.extensions = [
      this.section("Installed", this.row("Your extensions", "Each one gets a memory limit; one that grows past it is switched off.", extList, true)),
      this.section("Add an extension",
        this.row("Find extensions", "Opens addons.mozilla.org. Press Add to Firefox on any extension there and Cold Fox installs it.", this.button("Browse extensions", openAmo, "primary")),
        this.row("From an address", "Or paste the address of an extension's page.", el("div", { class: "pstack" }, extUrl,
          this.button("Add from address", () => runExt(ExtManager.installFromUrl(extUrl.value, extConfirm)), "primary"))),
        this.row("From a file", "An .xpi file you downloaded.", this.button("Choose a file...", () => {
          let fp = Cc["@mozilla.org/filepicker;1"].createInstance(Ci.nsIFilePicker);
          fp.init(window.browsingContext, tr("Choose an extension"), Ci.nsIFilePicker.modeOpen);
          fp.appendFilter(tr("Extensions (*.xpi)"), "*.xpi");
          fp.open(r => r === Ci.nsIFilePicker.returnOK && runExt(ExtManager.installFromFile(fp.file.path, extConfirm)));
        })),
        this.row("", "", extStatus)),
      this.section("Limits",
        this.row("Memory limit per extension", "Extensions over the limit are switched off.", this.select([
          { value: 50, label: "50 MB (strict)" },
          { value: 150, label: "150 MB (balanced)" },
          { value: 300, label: "300 MB (relaxed)" },
          { value: 0, label: "No limit" },
        ], () => Services.prefs.getIntPref("coldfox.ext.limitMB", 150), v => {
          Services.prefs.setIntPref("coldfox.ext.limitMB", v);
          ExtManager.enforce().catch(console.error); // not only at the next minute's check
        })),
        this.row("", "Some extensions need browser features Cold Fox does not provide yet (such as bookmarks, history or their own new tab page) and will only partly work.", "")),
    ];

    // Import & data
    let importStatus = el("span", { class: "pstatus" });
    cats.import = [
      this.section("Import from another browser",
        ...(this.importSources.length ? this.importSources.map(src => this.row(src.label, src.kind === "firefox" ? "Bookmarks, history and cookies, so you stay signed in. Saved passwords are not copied." : "Bookmarks and history. Sign-ins and passwords are not copied.",
          Object.assign(this.button("Import", async () => {
            importStatus.textContent = tr("Importing from {browser}...", { browser: src.label });
            try {
              let r = await ColdFoxImport.run(src);
              importStatus.textContent = tr("Imported {bookmarks} new bookmarks, {history} history entries and {cookies} cookies from {browser}.", { bookmarks: r.bookmarks, history: r.history, cookies: r.cookies, browser: src.label }) + (r.errors.length ? " " + tr("Some data could not be read.") : "");
              renderBookmarks();
            } catch (e) {
              importStatus.textContent = tr("Import failed: {error}", { error: e.message });
            }
          }), { ariaLabel: tr("Import from {browser}", { browser: src.label }) }))) : [this.row("No other browsers found", "Cold Fox looks for Chrome, Edge, Brave, Opera, Firefox, Zen and more than 20 others.", "")]),
        this.row("", "", importStatus)),
    ];
    // About
    const open = url => () => newTab(url);
    // AI agent
    let agentStatus = el("span", { class: "pstatus", text: ColdFoxAgent.status });
    const agentPaint = () => { agentStatus.textContent = ColdFoxAgent.status; };
    if (!this.agentPaint) {
      ColdFoxAgentListeners.push(() => this.agentPaint());
    }
    this.agentPaint = agentPaint;
    this.syncers.push(agentPaint);
    let agentCmd = this.input("", ColdFoxAgent.command, 340);
    agentCmd.readOnly = true;
    follow(agentCmd, () => ColdFoxAgent.command);
    const copy = text => Cc["@mozilla.org/widget/clipboardhelper;1"].getService(Ci.nsIClipboardHelper).copyString(text);
    cats.agent = [
      this.section("AI agent link",
        this.row("Let an AI agent see my pages", "Connect an agent such as Claude so it can read the pages you have open. It can only look: it cannot click, type or change anything. Off by default.",
          this.toggle(() => ColdFoxAgent.enabled, v => { ColdFoxAgent.setEnabled(v); agentCmd.value = ColdFoxAgent.command; agentPaint(); })),
        this.row("Status", "", agentStatus)),
      this.section("Connect Claude Code",
        this.row("Command", "Run this in a terminal, in the folder where you use Claude Code. It contains your secret access key, so do not share it.",
          el("div", { class: "pstack" }, agentCmd, this.button("Copy command", () => copy(ColdFoxAgent.command), "primary")), true),
        this.row("New access key", "Makes the old key stop working. Then run \u201cclaude mcp remove cold-fox\u201d and the new command.",
          this.button("Create new key", () => { ColdFoxAgent.newToken(); agentCmd.value = ColdFoxAgent.command; }))),
      this.section("Privacy",
        this.row("Pages with a password field", "By default an agent cannot read a page that asks for a password. Turn this on to allow it.",
          this.toggle(() => Services.prefs.getBoolPref("coldfox.agent.sensitive", false), v => Services.prefs.setBoolPref("coldfox.agent.sensitive", v))),
        this.row("", "The link only works on this computer and needs the access key. Nothing is sent anywhere by Cold Fox.", "")),
    ];

    // The button is there only when a newer version has been released.
    let updateStatus = el("span", { class: "pstatus" });
    let updateButton = this.button("", () => newTab(ColdFoxUpdates.page), "primary");
    const paintUpdate = () => {
      let newer = ColdFoxUpdates.newer;
      updateStatus.textContent = !ColdFoxUpdates.enabled ? "Checking is turned off."
        : newer ? tr("Cold Fox {version} is out.", { version: newer })
        : ColdFoxUpdates.latest ? "No newer version has been released." : "Not checked yet.";
      updateButton.textContent = tr("Get version {version}", { version: newer });
      updateButton.hidden = !newer;
    };
    paintUpdate();
    this.syncers.push(paintUpdate);
    cats.about = [
      this.section("Cold Fox \u00d7 Vexocode",
        this.row("Cold Fox", "Leave tracks in snow, not on the web. A fast, low-memory browser on the Gecko engine, with its own interface.", versions()),
        this.row("Made together with Vexocode", "A hobby project: no company, no revenue. Made by Cold Fox and Vexocode.", this.button("Vexocode on Discord", open("https://dsc.gg/vexocode")))),
      this.section("Updates",
        this.row("Check for new versions", "Asks github.com once a day which release is the latest. Nothing is downloaded or installed.",
          this.toggle(() => ColdFoxUpdates.enabled, v => {
            Services.prefs.setBoolPref("coldfox.update.check", v);
            paintUpdate();
            ColdFoxUpdates.check().then(paintUpdate);
          })),
        this.row("New version", "To update, download the installer from the release page and run it over this copy. Your data stays.",
          el("div", { class: "pstack" }, updateButton, updateStatus))),
      this.section("Project",
        this.row("Open source", "Cold Fox is open source (MPL 2.0). Code, issues and releases are on GitHub.", this.button("Open GitHub", open("https://github.com/coldfox-browser/cold-fox"))),
        this.row("Report a problem", "Found a bug or want a feature? Tell us on GitHub.", this.button("Report", open("https://github.com/coldfox-browser/cold-fox/issues"))),
        this.row("Licenses", "Cold Fox is MPL 2.0. The Gecko engine and its libraries keep their own licenses.", this.button("View licenses", open("https://github.com/coldfox-browser/cold-fox/blob/main/LICENSE")))),
    ];
    return cats;
  },

  // ----- page -----
  async open() {
    try {
      await SearchService.init();
      this.engines = await SearchService.getVisibleEngines();
    } catch (e) {
      this.engines = [];
    }
    try {
      this.importSources = await ColdFoxImport.detect();
    } catch (e) {
      this.importSources = [];
    }
    this.render();
  },

  render() {
    let root = $("prefs");
    let cats = this.build();
    let nav = el("nav", { class: "pnav", "aria-label": "Settings categories" }, ...this.CATEGORIES.map(c => {
      let b = el("button", { type: "button", class: "pnavitem", "data-key": c.id }, el("span", { class: "pico", "aria-hidden": "true", text: c.icon }), el("span", { text: c.label }));
      b.toggleAttribute("on", !this.query && c.id === this.category);
      if (!this.query && c.id === this.category) {
        b.setAttribute("aria-current", "page");
      }
      b.addEventListener("click", () => {
        this.query = "";
        this.category = c.id;
        this.render();
      });
      return b;
    }));
    let search = el("input", { type: "search", class: "psearch", placeholder: "Find in Settings", "aria-label": "Find in Settings", spellcheck: "false", id: "prefs-search" });
    search.value = this.query;
    search.addEventListener("input", () => {
      this.query = search.value.trim().toLowerCase();
      this.paintBody(cats, body);
      nav.querySelectorAll(".pnavitem").forEach((b, i) => {
        let on = !this.query && this.CATEGORIES[i].id === this.category;
        b.toggleAttribute("on", on);
        if (on) {
          b.setAttribute("aria-current", "page");
        } else {
          b.removeAttribute("aria-current");
        }
      });
    });
    let body = el("div", { class: "pbody" });
    this.paintBody(cats, body);
    // picking a category rebuilds the page: the focus stays on its button
    let restore = ColdFoxA11y.keepFocus(root);
    root.replaceChildren(el("div", { class: "pwrap" },
      el("aside", { class: "pside" }, el("h1", { text: "Settings" }), nav),
      el("main", { class: "pmain" }, el("div", { class: "ptop" }, search), body)));
    restore();
    if (this.query) {
      search.focus();
      search.setSelectionRange(search.value.length, search.value.length);
    }
  },

  paintBody(cats, body) {
    body.replaceChildren();
    queueMicrotask(() => body.querySelectorAll(".pstatus").forEach(s => s.setAttribute("role", "status")));
    let q = this.query;
    if (!q) {
      let c = this.CATEGORIES.find(x => x.id === this.category);
      // the search may have hidden rows of this page
      cats[this.category].forEach(sec => sec.querySelectorAll(".prow").forEach(r => (r.hidden = false)));
      body.append(el("h1", { text: c.label }), ...cats[this.category]);
      return;
    }
    let found = 0;
    for (let c of this.CATEGORIES) {
      for (let sec of cats[c.id]) {
        let rows = [...sec.querySelectorAll(".prow")].filter(r => r.dataset.text.includes(q) || (sec.firstChild.textContent + " " + tr(sec.firstChild.textContent)).toLowerCase().includes(q));
        if (!rows.length) {
          continue;
        }
        found += rows.length;
        sec.querySelectorAll(".prow").forEach(r => (r.hidden = !rows.includes(r)));
        body.append(el("div", { class: "pcrumb", text: c.label }), sec);
      }
    }
    if (!found) {
      body.append(el("p", { class: "pstatus", text: tr("Nothing matches \u201c{query}\u201d.", { query: q }) }));
    }
  },
};

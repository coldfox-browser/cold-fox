/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

// Cold Fox start page. It is drawn by the browser itself, so a "New tab" costs
// no page process and no memory beyond a few elements.

const WEATHER_CODES = {
  0: "Clear sky", 1: "Mostly clear", 2: "Partly cloudy", 3: "Overcast", 45: "Fog", 48: "Rime fog",
  51: "Light drizzle", 53: "Drizzle", 55: "Heavy drizzle", 61: "Light rain", 63: "Rain", 65: "Heavy rain",
  66: "Freezing rain", 67: "Freezing rain", 71: "Light snow", 73: "Snow", 75: "Heavy snow", 77: "Snow grains",
  80: "Rain showers", 81: "Rain showers", 82: "Violent showers", 85: "Snow showers", 86: "Snow showers",
  95: "Thunderstorm", 96: "Thunderstorm with hail", 99: "Thunderstorm with hail",
};

const Home = {
  timer: null,
  ticks: 0,

  on(name, def = true) {
    return Services.prefs.getBoolPref("coldfox.home." + name, def);
  },

  greeting(d) {
    let h = d.getHours();
    return h < 5 ? "Good night" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
  },

  // focus: false when it is only repainted, so the keyboard stays where it is
  show(focus = true) {
    let typed = $("home-search")?.value;
    this.build(focus);
    if (!focus && typed && $("home-search")) {
      $("home-search").value = typed;
    }
    clearInterval(this.timer);
    this.ticks = 0;
    this.timer = setInterval(() => this.tick(), 1000);
    this.tick();
    this.refreshWeather();
  },

  hide() {
    clearInterval(this.timer);
    this.timer = null;
  },

  // Blocked-ads counter is stored across sessions.
  flushStats() {
    let delta = AdBlock.blocked - AdBlock.saved;
    if (delta > 0) {
      let total = Services.prefs.getIntPref("coldfox.stats.blocked", 0) + delta;
      Services.prefs.setIntPref("coldfox.stats.blocked", total);
      AdBlock.saved = AdBlock.blocked;
    }
  },

  lifetimeBlocked() {
    return Services.prefs.getIntPref("coldfox.stats.blocked", 0) + (AdBlock.blocked - AdBlock.saved);
  },

  topSites() {
    let seen = new Set();
    let out = [];
    for (let it of [...ColdFoxStore.bookmarks, ...ColdFoxStore.history]) {
      let u;
      try {
        u = new URL(it.url);
      } catch (e) {
        continue;
      }
      // Bookmarked files and data: pages have no site name: no tile, and no letter for one.
      let host = u.host.replace(/^www\./, "");
      if (!host || seen.has(u.host)) {
        continue;
      }
      seen.add(u.host);
      out.push({ url: it.url, host });
      if (out.length >= 10) {
        break;
      }
    }
    return out;
  },

  // Real site icon, only from what was saved while the page was open (see
  // ColdFoxIconChild.sys.mjs). The start page itself never asks a site for it.
  async favicon(site, ico) {
    const { IconStore } = ChromeUtils.importESModule("resource:///modules/ColdFoxIconParent.sys.mjs");
    let src = await IconStore.get(site.url);
    if (!src) {
      return;
    }
    // The letter stays unless the saved bytes really are a usable image.
    let img = el("img", { alt: "", class: "fav" });
    img.addEventListener("load", () => {
      if (img.naturalWidth >= 16) {
        ico.textContent = "";
        ico.style.background = "rgba(255,255,255,.92)";
        ico.append(img);
      }
    });
    img.src = src;
  },

  card(title, cls, ...kids) {
    return el("section", { class: "card " + cls }, el("h3", { text: title }), ...kids);
  },

  // Notes written in another window: without this the next key here would overwrite them.
  syncNotes() {
    let ta = $("home-notes");
    if (ta && !(document.hasFocus() && document.activeElement === ta)) {
      let text = Services.prefs.getStringPref("coldfox.home.notestext", "");
      if (ta.value !== text) {
        ta.value = text;
      }
    }
  },

  paintEngine() {
    let input = $("home-search");
    if (input) {
      SearchService.init().then(() => {
        input.placeholder = tr("Search with {engine} or type an address", { engine: SearchService.defaultEngine.name });
        input.setAttribute("aria-label", input.placeholder);
      }).catch(() => {});
    }
  },

  placeChanged() {
    this.paintWeather();
    if (homeTab) {
      this.refreshWeather().catch(console.error);
    }
  },

  build(focus = true) {
    let root = $("home");
    let parts = [];
    if (this.on("clock")) {
      parts.push(el("div", { class: "hero" },
        el("div", { id: "home-greet", class: "greet" }),
        el("div", { id: "home-time", class: "time" }),
        el("div", { id: "home-date", class: "date" })));
    }
    if (this.on("search")) {
      let input = el("input", { id: "home-search", type: "text", spellcheck: "false", placeholder: "Search the web or type an address", "aria-label": "Search the web or type an address" });
      input.addEventListener("keydown", async e => {
        if (e.key === "Enter" && input.value.trim()) {
          let url = await resolveInput(input.value);
          if (url && selected) {
            load(selected, url);
          }
        }
      });
      parts.push(el("div", { class: "searchrow" }, el("img", { src: "chrome://branding/content/about-logo.svg", alt: "" }), input));
      // Unless you are already typing in the address bar, as after Ctrl+T, or walking
      // the tabs with the keyboard.
      setTimeout(() => !focus || document.activeElement?.closest?.("#urlbar, #tabs") || input.focus(), 50);
    }
    let grid = el("div", { class: "grid" });
    if (this.on("links")) {
      let sites = this.topSites();
      let tiles = sites.length ? el("div", { class: "tiles" }, ...sites.map(s => {
        let hue = [...s.host].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7);
        let ico = el("span", { class: "ico", "aria-hidden": "true", text: s.host[0].toUpperCase(), style: "background: hsl(" + hue + " 55% 42%)" });
        let t = el("button", { class: "tile", type: "button", title: s.url, "aria-label": s.host },
          ico,
          el("span", { class: "lbl", text: s.host }));
        t.addEventListener("click", () => load(selected, s.url));
        this.favicon(s, ico).catch(console.error);
        return t;
      })) : el("p", { class: "empty", text: "Sites you visit and bookmark will show up here." });
      let links = this.card("Quick links", "w-links", tiles);
      links.classList.add("wide");
      grid.append(links);
    }
    if (this.on("calendar")) {
      grid.append(this.calendar());
    }
    if (this.on("stats")) {
      grid.append(this.card("Your browser", "w-stats", el("div", { class: "statrow" },
        el("div", { class: "stat" }, el("b", { id: "stat-blocked", text: "0" }), el("span", { text: "ads and trackers blocked" })),
        el("div", { class: "stat" }, el("b", { id: "stat-mem", text: "..." }), el("span", { text: "memory in use now" })),
        el("div", { class: "stat" }, el("b", { id: "stat-tabs", text: "0" }), el("span", { text: "tabs asleep" })))));
    }
    if (this.on("weather")) {
      grid.append(this.card("Weather", "w-weather", el("div", { id: "weather-box" })));
    }
    if (this.on("notes")) {
      let ta = el("textarea", { id: "home-notes", spellcheck: "false", placeholder: "Quick notes. Saved on this computer.", "aria-label": "Notes, saved on this computer" });
      ta.value = Services.prefs.getStringPref("coldfox.home.notestext", "");
      let timer = null;
      ta.addEventListener("input", () => {
        clearTimeout(timer);
        timer = setTimeout(() => Services.prefs.setStringPref("coldfox.home.notestext", ta.value), 600);
      });
      grid.append(this.card("Notes", "w-notes", ta));
    }
    if (grid.children.length) {
      parts.push(grid);
    }
    if (!parts.length) {
      parts.push(el("p", { class: "empty", text: "Everything on this page is turned off. You can bring it back in Settings." }));
    }
    root.replaceChildren(el("div", { class: "home-inner" }, ...parts));
    this.paintEngine();
    this.paintWeather();
  },

  calendar() {
    let now = new Date();
    let first = new Date(now.getFullYear(), now.getMonth(), 1);
    let lead = (first.getDay() + 6) % 7;
    let days = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    // 1 January 2024 was a Monday
    let cells = [1, 2, 3, 4, 5, 6, 7].map(d => el("span", { class: "dn", text: new Date(2024, 0, d).toLocaleDateString(ColdFoxL10n.locale, { weekday: "narrow" }).toUpperCase() }));
    for (let i = 0; i < lead; i++) {
      cells.push(el("span", { class: "d off" }));
    }
    for (let d = 1; d <= days; d++) {
      cells.push(el("span", { class: "d" + (d === now.getDate() ? " today" : ""), text: String(d) }));
    }
    // Read as one line: thirty lone numbers would tell a screen reader nothing.
    let today = tr("Calendar. Today is {date}", { date: now.toLocaleDateString(ColdFoxL10n.locale, { weekday: "long", day: "numeric", month: "long", year: "numeric" }) });
    let card = el("section", { class: "card w-cal", role: "img", "aria-label": today }, el("div", { class: "cal-head", text: now.toLocaleDateString(ColdFoxL10n.locale, { month: "long" }) }),
      el("div", { class: "cal-grid" }, ...cells));
    return card;
  },

  // Writing the same text again still repaints the page, so only changes are written.
  put(id, text) {
    let e = $(id);
    text = tr(text); // or the translated text would look changed every time
    if (e && e.textContent !== text) {
      e.textContent = text;
    }
  },

  tick() {
    if (document.hidden) {
      return;
    }
    let d = new Date();
    if ($("home-time")) {
      this.put("home-time", d.toLocaleTimeString(ColdFoxL10n.locale, { hour: "2-digit", minute: "2-digit" }));
      this.put("home-date", d.toLocaleDateString(ColdFoxL10n.locale, { weekday: "long", day: "numeric", month: "long" }));
      this.put("home-greet", this.greeting(d));
    }
    if (this.ticks++ % 5 === 0) {
      this.flushStats();
      this.paintStats();
    }
  },

  async paintStats() {
    if (!$("stat-blocked")) {
      return;
    }
    this.put("stat-blocked", this.lifetimeBlocked().toLocaleString(ColdFoxL10n.locale));
    this.put("stat-tabs", tr("{current} of {total}", { current: tabs.filter(t => t.sleeping && !t.crashed).length, total: tabs.length }));
    try {
      let info = await ChromeUtils.requestProcInfo();
      let bytes = info.memory + info.children.reduce((a, c) => a + c.memory, 0);
      this.put("stat-mem", Math.round(bytes / 1048576) + " MB");
    } catch (e) {
      // not available
    }
  },

  // ----- weather (Open-Meteo, only after the user types a city) -----
  place() {
    try {
      return JSON.parse(Services.prefs.getStringPref("coldfox.home.place", "null"));
    } catch (e) {
      return null;
    }
  },

  // Looks the city up by name and stores it with its coordinates. Returns a message for the user.
  async setCity(name) {
    name = name.trim();
    if (!name) {
      return "Type a city first.";
    }
    try {
      let r = await (await fetch("https://geocoding-api.open-meteo.com/v1/search?count=1&language=" + ColdFoxL10n.lang + "&format=json&name=" + encodeURIComponent(name))).json();
      let hit = r.results?.[0];
      if (!hit) {
        return "City not found.";
      }
      let label = hit.name + (hit.country ? ", " + hit.country : "");
      Services.prefs.setStringPref("coldfox.home.place", JSON.stringify({ name: label, lat: hit.latitude, lon: hit.longitude }));
      this.weatherData = null;
      await this.refreshWeather(true);
      this.paintWeather();
      return tr("Showing weather for {place}.", { place: label });
    } catch (e) {
      return "Could not reach the weather service.";
    }
  },

  clearCity() {
    Services.prefs.clearUserPref("coldfox.home.place");
    this.weatherData = null;
    this.paintWeather();
  },

  paintWeather() {
    let box = $("weather-box");
    if (!box) {
      return;
    }
    let restore = globalThis.ColdFoxA11y?.keepFocus(box);
    this.drawWeather(box);
    restore?.();
  },

  drawWeather(box) {
    let place = this.place();
    // the city may have been changed in another window
    let data = this.weatherData?.where === place?.lat + "," + place?.lon ? this.weatherData : null;
    if (!place) {
      let input = el("input", { type: "text", class: "field", placeholder: "Your city", "aria-label": "Your city" });
      let btn = el("button", { type: "button", class: "action primary", text: "Show weather" });
      let msg = el("p", { class: "status", role: "status" });
      const go = async () => {
        msg.textContent = tr("Looking up {place}...", { place: input.value });
        msg.textContent = await this.setCity(input.value);
      };
      btn.addEventListener("click", go);
      input.addEventListener("keydown", e => e.key === "Enter" && go());
      box.replaceChildren(el("p", { class: "empty", text: "Type your city to see the weather. open-meteo.com gets the city name you type, then the coordinates of that city." }), input, btn, msg);
      return;
    }
    if (!data) {
      box.replaceChildren(el("p", { class: "empty", text: tr("Loading weather for {place}...", { place: place.name }) }));
      return;
    }
    let change = el("button", { type: "button", class: "link", text: "Change city" });
    change.addEventListener("click", () => {
      this.clearCity();
    });
    box.replaceChildren(
      el("div", { class: "wx" }, el("b", { class: "deg", text: Math.round(data.temp) + "\u00b0" }),
        el("div", {}, el("div", { text: WEATHER_CODES[data.code] || "Weather" }), el("span", { class: "sub", text: place.name }))),
      el("p", { class: "sub", text: tr("High {max}\u00b0  Low {min}\u00b0  Wind {wind} km/h", { max: Math.round(data.max), min: Math.round(data.min), wind: Math.round(data.wind) }) }),
      change);
  },

  async refreshWeather(force = false) {
    let place = this.place();
    if (!place || !this.on("weather")) {
      return;
    }
    let where = place.lat + "," + place.lon;
    if (!force && (this.asking === where || (this.weatherData?.where === where && Date.now() - this.weatherAt < 1800000))) {
      return;
    }
    this.asking = where;
    try {
      let r = await (await fetch("https://api.open-meteo.com/v1/forecast?latitude=" + place.lat + "&longitude=" + place.lon +
        "&current=temperature_2m,weather_code,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=1")).json();
      this.weatherData = {
        where,
        temp: r.current.temperature_2m, code: r.current.weather_code, wind: r.current.wind_speed_10m,
        max: r.daily.temperature_2m_max[0], min: r.daily.temperature_2m_min[0],
      };
      this.weatherAt = Date.now();
      this.paintWeather();
    } catch (e) {
      console.error("weather", e);
    } finally {
      this.asking = null;
    }
  },
};

window.addEventListener("unload", () => Home.flushStats());

try {
  ChromeUtils.registerWindowActor("ColdFoxIcon", {
    parent: { esModuleURI: "resource:///modules/ColdFoxIconParent.sys.mjs" },
    child: { esModuleURI: "resource:///modules/ColdFoxIconChild.sys.mjs", events: { pageshow: {} } },
    matches: ["http://*/*", "https://*/*"],
    messageManagerGroups: ["browsers"],
    remoteTypes: ["web"],
    safeForUntrustedWebProcess: true,
  });
} catch (e) {
  // already registered by another window
}

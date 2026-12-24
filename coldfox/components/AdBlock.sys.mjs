/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Cold Fox ad and tracker blocker. Watches every network request made for web
// pages and cancels the ones that match a filter list. Understands the common
// part of the EasyList / uBlock syntax: ||domain^ , ||domain/path , @@ rules.
// Page-element hiding is not done (network blocking only).

const { setTimeout, setInterval } = ChromeUtils.importESModule("resource://gre/modules/Timer.sys.mjs");
const PREF_ENABLED = "coldfox.adblock";
const PREF_LISTS = "coldfox.adblock.lists";
const LIST_FILE = "adblock-list.txt";
const INDEX_FILE = "adblock-index.json";
const COSMETIC_DIR = "coldfox-cosmetic";
const COSMETIC_FILE = "adblock-cosmetic.css";
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // lists older than this are downloaded again

// Built-in hiding rules, used on top of the downloaded lists.
const BUILTIN_HIDE = [
  ".adsbygoogle", "ins.adsbygoogle", "[id^=\"google_ads_\"]", "[id^=\"div-gpt-ad\"]",
  ".ad-banner", ".ad-container", ".ad-slot", ".ad-wrapper", ".advert", ".advertisement",
  ".banner-ad", ".sponsored-content", ".sponsored-ad", "#ad-banner", "#adbox", "#ad_box",
  "[data-ad-slot]", "[data-google-query-id]", "iframe[src*=\"doubleclick.net\"]",
  "iframe[src*=\"googlesyndication.com\"]", "iframe[src*=\"adnxs.com\"]",
  "iframe[id^=\"google_ads_iframe\"]", ".taboola", "[id^=\"taboola-\"]", "[id^=\"outbrain\"]",
  ".OUTBRAIN", ".trc_related_container",
];

// Built-in list, used until a downloaded one exists and as a fallback.
const BUILTIN = `
doubleclick.net
googlesyndication.com
googleadservices.com
adservice.google.com
pagead2.googlesyndication.com
googletagservices.com
google-analytics.com
googletagmanager.com
adnxs.com
adsrvr.org
advertising.com
adform.net
criteo.com
criteo.net
taboola.com
outbrain.com
revcontent.com
mgid.com
pubmatic.com
rubiconproject.com
openx.net
casalemedia.com
indexww.com
smartadserver.com
adcolony.com
amazon-adsystem.com
media.net
moatads.com
scorecardresearch.com
quantserve.com
quantcount.com
2mdn.net
serving-sys.com
yieldmo.com
sharethrough.com
teads.tv
33across.com
bidswitch.net
contextweb.com
lijit.com
sovrn.com
adroll.com
bluekai.com
krxd.net
demdex.net
everesttech.net
facebook.net^$third-party
connect.facebook.net
an.facebook.com
analytics.twitter.com
ads-twitter.com
ads.linkedin.com
px.ads.linkedin.com
analytics.tiktok.com
ads.tiktok.com
hotjar.com
mouseflow.com
fullstory.com
crazyegg.com
segment.io
mixpanel.com
amplitude.com
branch.io
adjust.com
appsflyer.com
onesignal.com
chartbeat.net
newrelic.com^$third-party
nr-data.net
exoclick.com
trafficjunky.com
popads.net
propellerads.com
adsterra.com
hilltopads.net
clickadu.com
zedo.com
adbrite.com
adtech.de
adtechus.com
yandex.ru/ads
mc.yandex.ru
an.yandex.ru
adfox.ru
ads.yahoo.com
analytics.yahoo.com
gemini.yahoo.com
ib.adnxs.com
securepubads.g.doubleclick.net
stats.g.doubleclick.net
pixel.facebook.com
pixel.quantserve.com
bat.bing.com
clarity.ms
ads.pubmatic.com
ads.rubiconproject.com
cdn.adsafeprotected.com
adsafeprotected.com
doubleverify.com
`;

export const AdBlock = {
  enabled: false,
  blocked: 0,
  perBrowser: new WeakMap(),
  onBlock: null, // callback(browser, total)
  _domains: new Set(),
  _paths: new Map(), // host -> [path prefixes]
  _allow: new Set(),
  _generic: new Set(), // simple ".class" / "#id" selectors hidden everywhere
  _hostCss: new Map(), // host -> [selectors]
  _rules: 0,
  _inited: false,
  _updating: null, // the update() in progress, if any

  get ruleCount() {
    return this._rules;
  },

  updated: 0, // when the downloaded lists were saved (ms since 1970), 0 if there are none

  countFor(browser) {
    return this.perBrowser.get(browser) || 0;
  },

  resetFor(browser) {
    this.perBrowser.set(browser, 0);
  },

  async init() {
    if (this._inited) {
      return;
    }
    this._inited = true;
    this.enabled = Services.prefs.getBoolPref(PREF_ENABLED, true);
    this._load(BUILTIN);
    this._builtinRules = this._rules;
    // The big filter list is parsed after the window is up, in small slices, so
    // starting the browser never waits for it.
    this.ready = this._loadListLater();
    if (!Services.env.get("COLDFOX_AUTOTEST")) {
      // Not during startup, then again from time to time for a browser that stays open.
      setTimeout(() => this.refreshIfOld(), 60 * 1000);
      setInterval(() => this.refreshIfOld(), 6 * 60 * 60 * 1000);
    }
    let cssPath = PathUtils.join(PathUtils.profileDir, COSMETIC_DIR, COSMETIC_FILE);
    if (!(await IOUtils.exists(cssPath))) {
      await this._writeGenericCss();
    }
    let dirFile = Services.dirsvc.get("ProfD", Ci.nsIFile);
    dirFile.append(COSMETIC_DIR);
    let res = Services.io.getProtocolHandler("resource").QueryInterface(Ci.nsIResProtocolHandler);
    res.setSubstitution("coldfox-cosmetic", Services.io.newFileURI(dirFile));
    try {
      ChromeUtils.registerWindowActor("ColdFoxAdBlock", {
        parent: { esModuleURI: "resource:///modules/AdBlockParent.sys.mjs" },
        child: {
          esModuleURI: "resource:///modules/AdBlockChild.sys.mjs",
          events: { DOMDocElementInserted: {} },
        },
        allFrames: true,
        remoteTypes: ["web"],
        safeForUntrustedWebProcess: true,
        matches: ["http://*/*", "https://*/*"],
      });
    } catch (e) {
      console.error("adblock actor", e);
    }
    Services.obs.addObserver(this, "http-on-modify-request");
    Services.prefs.addObserver(PREF_ENABLED, this);
  },

  // Parsing ~100k filter lines costs seconds of CPU, so the result is kept as a
  // JSON index next to the list and simply read back on later starts.
  async _loadListLater() {
    try {
      let path = PathUtils.join(PathUtils.profileDir, LIST_FILE);
      let indexPath = PathUtils.join(PathUtils.profileDir, INDEX_FILE);
      if (await IOUtils.exists(path)) {
        this.updated = (await IOUtils.stat(path)).lastModified;
        await new Promise(r => setTimeout(r, Services.env.get("COLDFOX_AUTOTEST") ? 0 : 500));
        if (await this._loadIndex(path, indexPath)) {
          return;
        }
        await this._loadChunked(await IOUtils.readUTF8(path));
        await this._writeGenericCss(true);
        await this._saveIndex(indexPath);
      } else if (!Services.env.get("COLDFOX_AUTOTEST")) {
        // First run: fetch the full lists in the background.
        this.update().catch(() => {});
      }
    } catch (e) {
      console.error("adblock list", e);
    }
  },

  // Quiet weekly refresh. If it fails the old lists stay and the next check tries again.
  async refreshIfOld() {
    await this.ready;
    if (Date.now() - this.updated < MAX_AGE_MS) {
      return;
    }
    try {
      await this.update();
    } catch (e) {
      console.error("adblock refresh", e);
    }
  },

  async _loadIndex(listPath, indexPath) {
    if (!(await IOUtils.exists(indexPath))) {
      return false;
    }
    let [l, i] = [await IOUtils.stat(listPath), await IOUtils.stat(indexPath)];
    if (i.lastModified < l.lastModified) {
      return false;
    }
    let d = JSON.parse(await IOUtils.readUTF8(indexPath));
    if (d.v !== 1) {
      return false;
    }
    for (let x of d.domains) {
      this._domains.add(x);
    }
    for (let x of d.allow) {
      this._allow.add(x);
    }
    for (let x of d.generic) {
      this._generic.add(x);
    }
    for (let [h, v] of d.paths) {
      this._paths.set(h, v);
    }
    for (let [h, v] of d.hostCss) {
      this._hostCss.set(h, v);
    }
    this._rules += d.rules;
    return true;
  },

  async _saveIndex(indexPath) {
    await IOUtils.writeUTF8(indexPath, JSON.stringify({
      v: 1,
      rules: this._rules - this._builtinRules,
      domains: [...this._domains],
      allow: [...this._allow],
      generic: [...this._generic],
      paths: [...this._paths],
      hostCss: [...this._hostCss],
    }));
  },

  async _loadChunked(text) {
    let lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 4000) {
      this._loadLines(lines.slice(i, i + 4000));
      await new Promise(r => setTimeout(r, 0));
    }
  },

  // Parse filter text into the lookup tables.
  _load(text) {
    this._loadLines(text.split(/\r?\n/));
  },

  _loadLines(lines) {
    for (let raw of lines) {
      let line = raw.trim();
      if (!line || line[0] === "!" || line[0] === "[") {
        continue;
      }
      let cos = line.indexOf("##");
      if (cos >= 0) {
        this._cosmetic(line.slice(0, cos), line.slice(cos + 2));
        continue;
      }
      if (line.includes("#@#") || line.includes("#?#") || line.includes("#$#")) {
        continue;
      }
      let allow = false;
      if (line.startsWith("@@")) {
        allow = true;
        line = line.slice(2);
      }
      let opts = "";
      let d = line.indexOf("$");
      if (d >= 0) {
        opts = line.slice(d + 1);
        line = line.slice(0, d);
      }
      // Rules we cannot honour exactly are skipped rather than guessed.
      if (/(^|,)(~third-party|domain=|csp=|redirect|removeparam|popup|document|elemhide|generichide|badfilter)/.test(opts)) {
        continue;
      }
      line = line.replace(/^\|\|/, "").replace(/\^\|?$/, "");
      if (!/^[a-z0-9.-]+(\/[^*^|\s]*)?$/i.test(line)) {
        continue;
      }
      let slash = line.indexOf("/");
      let host = (slash < 0 ? line : line.slice(0, slash)).toLowerCase();
      if (!host.includes(".")) {
        continue;
      }
      if (allow) {
        if (slash < 0) {
          this._allow.add(host);
        }
      } else if (slash < 0) {
        this._domains.add(host);
        this._rules++;
      } else {
        let list = this._paths.get(host) || [];
        list.push(line.slice(slash));
        this._paths.set(host, list);
        this._rules++;
      }
    }
  },

  // One "domains##selector" rule. Only selectors we can safely express as plain
  // CSS are kept, so a single odd rule can never break the whole sheet.
  _cosmetic(domains, selector) {
    selector = selector.trim();
    if (!selector || /:(has|-abp|xpath|contains|matches|upward|style|remove|nth|not|is|where|if)|\+js\(|[{};\\@]/.test(selector)) {
      return;
    }
    if (!domains) {
      if (/^(\.|#)[\w-]+$/.test(selector) || /^[a-z]+(\.|#)[\w-]+$/.test(selector)) {
        this._generic.add(selector);
      }
      return;
    }
    if (domains.includes("~") || !/^[\w.,-]+$/.test(domains) || selector.length > 200) {
      return;
    }
    for (let d of domains.toLowerCase().split(",")) {
      let list = this._hostCss.get(d) || [];
      list.push(selector);
      this._hostCss.set(d, list);
    }
  },

  // CSS that hides ad containers on every page. Written to the profile and
  // served to pages through a resource:// alias.
  async _writeGenericCss(onlyIfChanged = false) {
    let rules = [];
    let all = [...BUILTIN_HIDE, ...this._generic];
    for (let i = 0; i < all.length; i += 500) {
      rules.push(all.slice(i, i + 500).join(",\n") + " { display: none !important; }");
    }
    let dir = PathUtils.join(PathUtils.profileDir, COSMETIC_DIR);
    await IOUtils.makeDirectory(dir, { ignoreExisting: true });
    let file = PathUtils.join(dir, COSMETIC_FILE);
    let css = rules.join("\n");
    if (onlyIfChanged && (await IOUtils.exists(file)) && (await IOUtils.readUTF8(file)) === css) {
      return;
    }
    await IOUtils.writeUTF8(file, css);
  },

  cssForHost(host) {
    host = host.toLowerCase();
    let out = [];
    for (let h = host; h.includes("."); h = h.slice(h.indexOf(".") + 1)) {
      let l = this._hostCss.get(h);
      if (l) {
        out.push(...l);
      }
    }
    if (!out.length) {
      return "";
    }
    return out.map(x => x + " { display: none !important; }").join("\n");
  },

  _hostMatches(set, host) {
    for (let h = host; h.includes("."); h = h.slice(h.indexOf(".") + 1)) {
      if (set.has(h)) {
        return true;
      }
    }
    return false;
  },

  shouldBlock(uri) {
    if (!/^https?$/.test(uri.scheme)) {
      return false;
    }
    let host = uri.host.toLowerCase();
    if (this._hostMatches(this._allow, host)) {
      return false;
    }
    if (this._hostMatches(this._domains, host)) {
      return true;
    }
    for (let h = host; h.includes("."); h = h.slice(h.indexOf(".") + 1)) {
      let list = this._paths.get(h);
      if (list && list.some(p => uri.pathQueryRef.startsWith(p))) {
        return true;
      }
    }
    return false;
  },

  observe(subject, topic) {
    if (topic === "nsPref:changed") {
      this.enabled = Services.prefs.getBoolPref(PREF_ENABLED, true);
      return;
    }
    if (!this.enabled) {
      return;
    }
    let channel = subject.QueryInterface(Ci.nsIChannel);
    let info = channel.loadInfo;
    // Only page content. Never our own (system) requests and never the page itself.
    if (!info || info.loadingPrincipal?.isSystemPrincipal || info.externalContentPolicyType === Ci.nsIContentPolicy.TYPE_DOCUMENT) {
      return;
    }
    if (!this.shouldBlock(channel.URI)) {
      return;
    }
    channel.cancel(Cr.NS_ERROR_ABORT);
    this.blocked++;
    let browser = info.browsingContext?.top?.embedderElement;
    if (browser) {
      let n = (this.perBrowser.get(browser) || 0) + 1;
      this.perBrowser.set(browser, n);
      this.onBlock?.(browser, n);
    }
  },

  // Downloads fresh lists (URLs from a pref, one per line) and saves them.
  // Calls made while one is running share its result.
  update() {
    this._updating ||= this._update().finally(() => (this._updating = null));
    return this._updating;
  },

  async _update() {
    let urls = Services.prefs.getStringPref(PREF_LISTS, "https://easylist.to/easylist/easylist.txt\nhttps://easylist.to/easylist/easyprivacy.txt").split(/\s+/).filter(Boolean);
    let text = "";
    let ok = 0;
    for (let u of urls) {
      try {
        let res = await fetch(u);
        let body = res.ok ? await res.text() : "";
        // A sign-in page of a public network is not a filter list.
        if (/^\s*[^<\s]/.test(body)) {
          text += body + "\n";
          ok++;
        }
      } catch (e) {
        console.error("adblock update", u, e);
      }
    }
    // Saved lists are only replaced by a complete download.
    if (!ok || (this.updated && ok < urls.length)) {
      throw new Error(ok ? "Could not download every list" : "Could not download any list");
    }
    await IOUtils.writeUTF8(PathUtils.join(PathUtils.profileDir, LIST_FILE), text);
    this._domains.clear();
    this._paths.clear();
    this._allow.clear();
    this._generic.clear();
    this._hostCss.clear();
    this._rules = 0;
    this._load(BUILTIN);
    await this._loadChunked(text);
    await this._writeGenericCss(true);
    await this._saveIndex(PathUtils.join(PathUtils.profileDir, INDEX_FILE));
    this.updated = Date.now();
    return this._rules;
  },
};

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
const INDEX_SLICE = 10000; // entries of the saved index added before the window gets a turn
const COSMETIC_DIR = "chrome"; // page processes are sandboxed and may only read this folder of the profile
const COSMETIC_FILE = "adblock-cosmetic.css";
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // lists older than this are downloaded again

// Request kinds a rule can name ($script, $image, ...), and the nsIContentPolicy types each
// covers. Anything not listed counts as "other".
const KINDS = ["other", "script", "image", "stylesheet", "object", "subdocument", "ping", "xmlhttprequest", "font", "media", "websocket"];
const KIND_OF_TYPE = { 2: "script", 3: "image", 21: "image", 4: "stylesheet", 5: "object", 7: "subdocument", 10: "ping", 19: "ping", 11: "xmlhttprequest", 20: "xmlhttprequest", 14: "font", 55: "font", 15: "media", 16: "websocket" };
const KIND_ALIASES = { css: "stylesheet", frame: "subdocument", xhr: "xmlhttprequest" };
// Options that change nothing about what a rule covers here.
const NO_EFFECT = new Set(["", "important", "match-case", "all"]);

// The part of a rule's options that limits which requests it covers: null for "all of them",
// otherwise [third-party only (0/1), bit mask of kinds (0 = any)]. undefined when an option
// is not one we know, so the rule cannot be honoured.
function limitOf(opts) {
  let third = 0;
  let wanted = 0;
  let unwanted = 0;
  for (let o of opts.split(",")) {
    if (o === "third-party" || o === "3p") {
      third = 1;
      continue;
    }
    if (NO_EFFECT.has(o)) {
      continue;
    }
    let not = o.startsWith("~");
    let name = not ? o.slice(1) : o;
    let bit = KINDS.indexOf(KIND_ALIASES[name] || name);
    if (bit < 0) {
      return undefined;
    }
    if (not) {
      unwanted |= 1 << bit;
    } else {
      wanted |= 1 << bit;
    }
  }
  let kinds = wanted || (unwanted ? ((1 << KINDS.length) - 1) & ~unwanted : 0);
  return third || kinds ? [third, kinds] : null;
}

// Whether a limited rule applies to this request. Without details about the request it does.
function applies(limit, request) {
  if (!limit || !request) {
    return true;
  }
  let [third, kinds] = limit;
  if (kinds && !(kinds & (1 << KINDS.indexOf(KIND_OF_TYPE[request.type] || "other")))) {
    return false;
  }
  return !third || request.thirdParty();
}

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
  // How many of those are already in the lifetime total (coldfox.stats.blocked). Every
  // window adds to that total, so they have to share this.
  saved: 0,
  perBrowser: new WeakMap(),
  onBlock: null, // callback(browser, total)
  _domains: new Set(), // hosts blocked for every request
  _limited: new Map(), // host -> [limits], for rules such as $third-party or $script
  _paths: new Map(), // host -> [[path prefix, limit]]
  _allow: new Set(), // hosts excepted for every request
  _allowLimited: new Map(), // host -> [limits], for exceptions with options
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
          await this._writeGenericCss(true); // the sheet may be missing or only hold the built-in rules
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
    // A damaged index is only a lost shortcut: the list itself is parsed again.
    let d;
    try {
      d = JSON.parse(await IOUtils.readUTF8(indexPath));
    } catch (e) {
      console.error("adblock index", e);
      return false;
    }
    let lists = ["domains", "allow", "generic", "limited", "allowLimited", "paths", "hostCss"];
    if (d?.v !== 3 || !lists.every(k => Array.isArray(d[k]))) {
      return false;
    }
    // About 100 000 entries: added in slices, so the window keeps answering meanwhile.
    // Exceptions first: a site with one is never blocked while the rest is still going in.
    for (let [table, list] of [
      [this._allow, d.allow], [this._allowLimited, d.allowLimited], [this._domains, d.domains],
      [this._limited, d.limited], [this._paths, d.paths], [this._generic, d.generic], [this._hostCss, d.hostCss],
    ]) {
      for (let i = 0; i < list.length; i += INDEX_SLICE) {
        for (let x of list.slice(i, i + INDEX_SLICE)) {
          table instanceof Set ? table.add(x) : table.set(x[0], x[1]);
        }
        await new Promise(r => setTimeout(r, 0));
      }
    }
    this._rules += d.rules;
    return true;
  },

  async _saveIndex(indexPath) {
    await IOUtils.writeUTF8(indexPath, JSON.stringify({
      v: 3,
      rules: this._rules - this._builtinRules,
      domains: [...this._domains],
      limited: [...this._limited],
      allow: [...this._allow],
      allowLimited: [...this._allowLimited],
      generic: [...this._generic],
      paths: [...this._paths],
      hostCss: [...this._hostCss],
    }), { tmpPath: indexPath + ".tmp" });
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
      let limit = limitOf(opts);
      if (limit === undefined) {
        continue;
      }
      line = line.replace(/^\|\|/, "").replace(/\^\|?$/, "");
      if (!/^[a-z0-9.-]+(\/[^*^|\s]*)?$/i.test(line)) {
        continue;
      }
      let slash = line.indexOf("/");
      let host = (slash < 0 ? line : line.slice(0, slash)).toLowerCase();
      // ".com/hit" and the like match inside a URL, which the host lookup cannot do.
      if (!host.includes(".") || host.startsWith(".")) {
        continue;
      }
      if (allow) {
        if (slash >= 0) {
          continue;
        }
        if (limit) {
          let list = this._allowLimited.get(host) || [];
          list.push(limit);
          this._allowLimited.set(host, list);
        } else {
          this._allow.add(host);
        }
      } else {
        if (slash >= 0) {
          let list = this._paths.get(host) || [];
          list.push([line.slice(slash), limit]);
          this._paths.set(host, list);
        } else if (limit) {
          let list = this._limited.get(host) || [];
          list.push(limit);
          this._limited.set(host, list);
        } else {
          this._domains.add(host);
        }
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
    await IOUtils.writeUTF8(file, css, { tmpPath: file + ".tmp" });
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

  // request: { type, thirdParty() } of the load, used by rules that are not for everything.
  shouldBlock(uri, request) {
    if (!/^https?$/.test(uri.scheme)) {
      return false;
    }
    let host = uri.host.toLowerCase();
    if (this._hostMatches(this._allow, host)) {
      return false;
    }
    for (let h = host; h.includes("."); h = h.slice(h.indexOf(".") + 1)) {
      if (this._allowLimited.get(h)?.some(limit => applies(limit, request))) {
        return false;
      }
    }
    if (this._hostMatches(this._domains, host)) {
      return true;
    }
    for (let h = host; h.includes("."); h = h.slice(h.indexOf(".") + 1)) {
      if (this._limited.get(h)?.some(limit => applies(limit, request))) {
        return true;
      }
      let list = this._paths.get(h);
      if (list && list.some(([path, limit]) => uri.pathQueryRef.startsWith(path) && applies(limit, request))) {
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
    let request = {
      type: info.externalContentPolicyType,
      // A request with no page behind it counts as third-party, as it was blocked before.
      thirdParty: () => !info.loadingPrincipal || info.loadingPrincipal.isThirdPartyURI(channel.URI),
    };
    if (!this.shouldBlock(channel.URI, request)) {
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
    // The startup parse may still be adding the old list; let it finish first.
    await this.ready;
    // Through a second file: a list cut short would be used for a week.
    let listPath = PathUtils.join(PathUtils.profileDir, LIST_FILE);
    await IOUtils.writeUTF8(listPath, text, { tmpPath: listPath + ".tmp", flush: true });
    this._domains.clear();
    this._limited.clear();
    this._paths.clear();
    this._allow.clear();
    this._allowLimited.clear();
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

// Told to the window the tab is in, so the counter reacts in every window.
AdBlock.onBlock = browser => browser.documentGlobal?.coldfoxAdBlocked?.(browser);

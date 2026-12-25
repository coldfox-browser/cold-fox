/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// A pretend Cold Fox for tests: the real window scripts (main.js, ui.js and friends)
// run in one Node context per window, with stand-ins for the engine. The windows share
// the profile folder (a Map), the preferences, the ExtBridge module and a clock that
// only moves when a test says so.

import fs from "node:fs";
import vm from "node:vm";
import { Document, Element, Target } from "./fake-dom.mjs";

const SCRIPTS = ["private", "store", "settings", "permissions", "crashes", "bookmarks", "history", "tabsearch", "zoom", "sidebar", "ui", "main"].map(name => {
  let url = new URL("../../content/" + name + ".js", import.meta.url);
  return new vm.Script(fs.readFileSync(url, "utf8"), { filename: url.pathname });
});

// Makes objects from a window's context comparable with deepEqual.
export const plain = value => JSON.parse(JSON.stringify(value));

const settle = async () => {
  for (let i = 0; i < 20; i++) {
    await new Promise(resolve => setImmediate(resolve));
  }
};

let copies = 0;

// The module that guards the profile's files, run against one app's stand-ins.
const SAFE_FILE = new vm.Script(fs.readFileSync(new URL("../../components/SafeFile.sys.mjs", import.meta.url), "utf8")
  .replace("export const SafeFile", "globalThis.SafeFile"), { filename: "SafeFile.sys.mjs" });
// The zoom chosen per site, the same way.
const SITE_ZOOM = new vm.Script(fs.readFileSync(new URL("../../components/SiteZoom.sys.mjs", import.meta.url), "utf8")
  .replaceAll("export const ", "var "), { filename: "SiteZoom.sys.mjs" });

// The preferences Cold Fox ships with (the plain ones: text, numbers and switches).
const DEFAULT_PREFS = [...fs.readFileSync(new URL("../../app/profile/coldfox.js", import.meta.url), "utf8")
  .matchAll(/^pref\("(coldfox\.[^"]+)", (".*"|-?\d+|true|false)\);/gm)]
  .map(([, name, value]) => [name, JSON.parse(value)]);

class Clock {
  now = 1_000_000;
  timers = new Map();
  last = 0;

  add(owner, fn, ms = 0, every = false) {
    this.timers.set(++this.last, { owner, fn, at: this.now + ms, every: every && Math.max(1, ms) });
    return this.last;
  }

  // Runs what falls due in the next `ms` milliseconds, letting promises settle in between.
  async tick(ms = 0) {
    let end = this.now + ms;
    await settle();
    for (;;) {
      let [id, next] = [...this.timers].sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0] || [];
      if (!next || next.at > end) {
        break;
      }
      this.now = Math.max(this.now, next.at);
      if (next.every) {
        next.at += next.every;
      } else {
        this.timers.delete(id);
      }
      next.fn();
      await settle();
    }
    this.now = Math.max(this.now, end);
  }
}

// The page inside one <browser> element.
class FakeBrowser extends Element {
  constructor(document, app) {
    super("browser", document);
    this.app = app;
    this.currentURI = { spec: "about:blank" };
    this.contentTitle = "";
    this.fullZoom = 1;
    this.canGoBack = false;
    this.canGoForward = false;
    this.progress = [];
    this.loads = [];
    // What the page answers when asked about typed text and scroll; null: it never does.
    this.page = { edited: false, scroll: { x: 0, y: 0 } };
    this.messages = [];
    this.permitUnload = true;
    this.history = { entries: [] };
    let actor = {
      sendQuery: () => (this.page ? Promise.resolve(this.page) : new Promise(() => {})),
      sendAsyncMessage: (name, data) => this.messages.push([name, data]),
    };
    let frame = { currentWindowGlobal: { getActor: () => actor } };
    this.webProgress = { isLoadingDocument: false };
    this.mediaController = { isPlaying: false, isAudible: false, addEventListener() {}, mute() {}, unmute() {} };
    this.browsingContext = {
      id: ++app.contexts,
      currentWindowGlobal: frame.currentWindowGlobal,
      getAllBrowsingContextsInSubtree: () => [frame],
      mediaController: this.mediaController,
      webProgress: this.webProgress,
      sessionHistory: { browser: this, reloadCurrentEntry: () => this.arrive(this.history.entries.at(-1)) },
      top: {},
    };
  }

  addProgressListener(listener) {
    this.progress.push(listener);
  }
  removeProgressListener(listener) {
    this.progress = this.progress.filter(l => l !== listener);
  }

  fixupAndLoadURIString(url) {
    this.loads.push(url);
    this.history.entries.push(url);
    if (this.app.arrive) {
      this.arrive(url);
    } else {
      this.webProgress.isLoadingDocument = true;
    }
  }

  // The page comes in: the address, the title and the progress listeners hear of it.
  arrive(url, title = this.app.titles[url] || "") {
    this.webProgress.isLoadingDocument = false;
    this.currentURI = { spec: url };
    this.contentTitle = title;
    for (let l of [...this.progress]) {
      l.onLocationChange?.({ isTopLevel: true }, null, { spec: url }, 0);
      l.onStateChange?.({ isTopLevel: true }, null, 0x10 | 0x80000, 0);
    }
  }

  async asyncPermitUnload() {
    return { permitUnload: this.permitUnload };
  }
}

export class App {
  clock = new Clock();
  // The profile folder.
  files = new Map();
  locked = new Set();
  // true: there is no room for copies.
  noCopies = false;
  prefs = new Map([...DEFAULT_PREFS, ["coldfox.setup.done", true]]);
  // Titles the pages at these addresses have.
  titles = {};
  // false: a page asked for stays on its way until a test calls arrive().
  arrive = true;
  windows = [];
  observers = [];
  prefObservers = [];
  contexts = 0;
  errors = [];
  // What a window leaves for when it is idle, and the engine services started then.
  idle = [];
  started = [];
  bookmarks = new Set();
  // What the store answers the address bar with; a test about suggestions puts its own.
  search = () => [];
  extBridgePromise = null;
  opening = [];
  loading = 0; // windows asked for whose page is not there yet

  constructor({ files = {}, prefs = {} } = {}) {
    for (let [name, value] of Object.entries(files)) {
      this.files.set("profile/" + name, typeof value === "string" ? value : JSON.stringify(value));
    }
    for (let [name, value] of Object.entries(prefs)) {
      this.prefs.set(name, value);
    }
  }

  // The parsed content of a file in the profile, or null.
  saved(name) {
    let text = this.files.get("profile/" + name);
    return text === undefined ? null : JSON.parse(text);
  }

  // The start of the program with the same profile: nothing in memory is kept.
  restart() {
    let next = new App();
    next.files = new Map(this.files);
    next.prefs = new Map(this.prefs);
    next.titles = this.titles;
    return next;
  }

  io() {
    // A path in `locked` cannot be read or replaced, as when another program holds it.
    let free = path => {
      if (this.locked.has(path)) {
        throw new Error("NotReadableError: " + path);
      }
    };
    let read = async path => {
      free(path);
      if (!this.files.has(path)) {
        throw new Error("NotFoundError: " + path);
      }
      return this.files.get(path);
    };
    return {
      exists: async path => this.files.has(path),
      read: async path => new TextEncoder().encode(await read(path)),
      readJSON: async path => JSON.parse(await read(path)),
      writeUTF8: async (path, text) => {
        free(path);
        this.files.set(path, text);
      },
      copy: async (from, to) => {
        if (this.noCopies) {
          throw new Error("NoSpaceError: " + to);
        }
        this.files.set(to, await read(from));
      },
      getChildren: async dir => [...this.files.keys()].filter(k => k.startsWith(dir + "/")),
      remove: async path => this.files.delete(path),
    };
  }

  pathUtils() {
    return { profileDir: "profile", join: (...parts) => parts.join("/"), filename: path => path.split("/").pop() };
  }

  // One for the whole program, as a system module is.
  get safeFile() {
    if (!this._safeFile) {
      let context = vm.createContext({ IOUtils: this.io(), PathUtils: this.pathUtils(), TextDecoder, console: { error: e => this.errors.push(e) } });
      SAFE_FILE.runInContext(context);
      this._safeFile = context.SafeFile;
    }
    return this._safeFile;
  }

  notify(topic) {
    this.observers.filter(o => o.topic === topic).forEach(o => o.fn(null, topic));
  }

  get siteZoom() {
    if (!this._siteZoom) {
      let SafeFile = this.safeFile;
      let context = vm.createContext({
        PathUtils: this.pathUtils(),
        ChromeUtils: { importESModule: () => ({ SafeFile }) },
        Services: { obs: { notifyObservers: (subject, topic) => this.notify(topic) } },
        console: { error: e => this.errors.push(e) },
      });
      SITE_ZOOM.runInContext(context);
      this._siteZoom = context.SiteZoom;
    }
    return this._siteZoom;
  }

  // Names in the profile.
  names() {
    return [...this.files.keys()].map(k => k.slice("profile/".length)).sort();
  }

  // Opens a window the way the browser does: urls are the links it was started with.
  async open({ urls = [], private: isPrivate = false, argument } = {}) {
    this.extBridgePromise ||= import("../../components/ExtBridge.sys.mjs?app" + copies++);
    let { ExtBridge } = await this.extBridgePromise;
    let win = new Window(this, ExtBridge, isPrivate, argument ?? (urls.join("\n") || undefined));
    this.windows.push(win);
    await win.start();
    await this.settle();
    return win;
  }

  // Waits until windows asked for by scripts are there too.
  async settle() {
    await this.clock.tick(0);
    while (this.opening.length || this.loading) {
      if (this.loading) {
        await this.clock.tick(50);
      }
      await Promise.all(this.opening.splice(0));
      await this.clock.tick(0);
    }
  }

  async tick(ms) {
    await this.clock.tick(ms);
    await this.settle();
  }

  // "quit-application-granted", then the windows go one by one.
  async quit() {
    for (let o of this.observers.filter(o => o.topic === "quit-application-granted")) {
      o.fn();
    }
    for (let win of [...this.windows]) {
      await win.close();
    }
  }
}

class Window {
  constructor(app, ExtBridge, isPrivate, argument) {
    this.app = app;
    this.private = isPrivate;
    this.closed = false;
    this.prompts = [];
    this.confirmAnswer = 0;
    this.document = new Document();
    this.events = new Target();
    this.browsers = [];
    this.context = vm.createContext(this.globals(ExtBridge, argument));
    this.context.window = vm.runInContext("globalThis", this.context);
    this.layoutTabs();
    // closed in main.xhtml
    for (let id of ["suggest", "tabsearch", "bookmarks", "hist", "findbar", "ctxmenu"]) {
      this.$(id).hidden = true;
    }
  }

  get type() {
    return this.private ? "coldfox:private" : "coldfox:main";
  }

  // Runs an expression among the window's own variables.
  run(code) {
    return vm.runInContext(code, this.context);
  }

  get tabs() {
    return this.run("tabs");
  }
  get selected() {
    return this.run("selected");
  }
  // The address of every tab, in the order shown.
  urls() {
    return Array.from(this.tabs, t => t.url); // an array of the test's own, for deepEqual
  }
  $(id) {
    return this.document.getElementById(id);
  }

  async start() {
    for (let script of SCRIPTS) {
      script.runInContext(this.context);
    }
    await Promise.all(this.events.emit("DOMContentLoaded", { target: this.document }));
    await this.app.clock.tick(0);
  }

  async close() {
    if (this.closed) {
      return;
    }
    this.events.emit("unload");
    this.closed = true;
    this.app.windows.splice(this.app.windows.indexOf(this), 1);
    for (let [id, t] of this.app.clock.timers) {
      if (t.owner === this) {
        this.app.clock.timers.delete(id);
      }
    }
    await this.app.settle();
  }

  // Where the tabs are on screen, by the layout: a column on the left in which pinned
  // tabs are small squares side by side, or one strip along the top.
  layoutTabs() {
    let strip = this.$("tabs");
    let insert = strip.insertBefore.bind(strip);
    strip.insertBefore = (node, before) => {
      node.rect = () => this.tabRect(node);
      return insert(node, before);
    };
  }

  tabRect(node) {
    let top = this.document.documentElement.dataset.layout === "top";
    let list = this.tabs.map(t => t.node);
    let i = list.indexOf(node);
    let pinned = list.filter(n => n.hasAttribute("pinned")).length;
    let box = (left, y, width, height) => ({ left, top: y, width, height, right: left + width, bottom: y + height });
    if (top) {
      return box(i * 100, 0, 100, 30);
    }
    // folded to the rail: one column of squares, the pinned ones too
    if (this.document.documentElement.hasAttribute("data-collapsed")) {
      return box(0, i * 40, 40, 40);
    }
    if (node.hasAttribute("pinned")) {
      // three squares in a row
      return box((i % 3) * 40, Math.floor(i / 3) * 40, 40, 40);
    }
    return box(0, Math.ceil(pinned / 3) * 40 + (i - pinned) * 40, 200, 40);
  }

  // Presses on a tab, moves the mouse there and lets go.
  drag(tab, x, y, { release = true } = {}) {
    let r = tab.node.getBoundingClientRect();
    let from = { x: r.left + 2, y: r.top + 2 };
    this.$("tabs").emit("mousedown", { target: tab.node, button: 0, clientX: from.x, clientY: from.y });
    this.events.emit("mousemove", { buttons: 1, clientX: x, clientY: y });
    if (release) {
      this.events.emit("mouseup", { button: 0, clientX: x, clientY: y });
    }
  }

  globals(ExtBridge, argument) {
    let app = this.app;
    let win = this;
    let document = this.document;
    document.createXULElement = () => {
      let b = new FakeBrowser(document, app);
      win.browsers.push(b);
      return b;
    };
    let pref = (name, fallback) => (app.prefs.has(name) ? app.prefs.get(name) : fallback);
    let setPref = (name, value) => {
      if (app.prefs.get(name) !== value) {
        app.prefs.set(name, value);
        app.prefObservers.filter(o => name.startsWith(o.branch)).forEach(o => o.fn(null, "nsPref:changed", name));
      }
    };
    let nothing = () => {};
    let Ci = new Proxy({
      nsIWebProgressListener: {
        STATE_START: 0x1, STATE_STOP: 0x10, STATE_IS_WINDOW: 0x80000,
        LOCATION_CHANGE_SAME_DOCUMENT: 0x1, LOCATION_CHANGE_ERROR_PAGE: 0x2,
      },
      nsIWebProgress: { NOTIFY_LOCATION: 1, NOTIFY_STATE_WINDOW: 2 },
      nsIChannel: class {},
    }, { get: (known, name) => known[name] || {} });
    let modules = {
      E10SUtils: { E10SUtils: { DEFAULT_REMOTE_TYPE: "web" } },
      Updates: { ColdFoxUpdates: { start: nothing } },
      SearchService: { SearchService: { init: async () => {}, defaultEngine: { getSubmission: q => ({ uri: { spec: "https://search.example/?q=" + encodeURIComponent(q) } }) } } },
      AdBlock: { AdBlock: { init: async () => {}, enabled: true, resetFor: nothing, countFor: () => 0 } },
      SpellCheck: { SpellCheck: { start: nothing, forgetSites: nothing } },
      SafeFile: { SafeFile: app.safeFile },
      SiteZoom: { SiteZoom: app.siteZoom },
      ExtManager: { ExtManager: { start: nothing, watchWebInstalls: nothing } },
      ExtensionParent: { ExtensionParent: {} },
      ExtBridge: { ExtBridge },
      ContextParent: { ColdFoxContextHook: {} },
      SafeBrowsing: { SafeBrowsing: { init: () => app.started.push("block lists") } },
      RemoteSecuritySettings: { RemoteSecuritySettings: { init: () => app.started.push("certificate revocation") } },
      Blocklist: { Blocklist: { loadBlocklistAsync: () => app.started.push("blocked extensions") } },
      Store: { ColdFoxStore: {
        load: async () => {}, bookmarks: [], history: [], recordVisit: nothing, clearHistory: nothing, folderNames: () => [], folderOf: () => "",
        search: (query, limit, open) => app.search(query, limit, open),
        matching: (query, list) => list.filter(it => (it.title + " " + it.url).toLowerCase().includes(query.toLowerCase())),
        isBookmarked: url => app.bookmarks.has(url),
      } },
      Permissions: { ColdFoxPermissions: { init: nothing, isCapturing: b => !!b.capturing } },
      SessionHistory: { SessionHistory: {
        collectFromParent: (url, body, history) => ({ entries: [...history.browser.history.entries] }),
        restoreFromParent: (history, saved) => (history.browser.history.entries = [...saved.entries]),
      } },
    };
    let quiet = { init: nothing };
    return {
      document,
      dump: nothing,
      console: { log: nothing, warn: nothing, error: e => app.errors.push(e) },
      Date: class extends Date {
        static now() {
          return app.clock.now;
        }
      },
      setTimeout: (fn, ms, ...args) => app.clock.add(win, () => fn(...args), ms),
      setInterval: (fn, ms) => app.clock.add(win, fn, ms, true),
      clearTimeout: id => app.clock.timers.delete(id),
      addEventListener: (type, fn, options) => this.events.addEventListener(type, fn, options),
      removeEventListener: (type, fn) => this.events.removeEventListener(type, fn),
      postMessage: data => this.events.emit("message", { data }),
      browsingContext: { usePrivateBrowsing: this.private },
      arguments: argument === undefined ? [] : [argument],
      fullScreen: false,
      innerWidth: 1280,
      innerHeight: 800,
      close: () => this.close(),
      focus: () => (app.focused = win),
      minimize: nothing,
      windowState: 3,
      STATE_MINIMIZED: 2,
      restore: () => (win.context.window.windowState = 3),
      ChromeUtils: {
        importESModule: url => modules[url.split("/").pop().split(".")[0]] || {},
        generateQI: () => nothing,
        registerWindowActor: nothing,
        idleDispatch: fn => app.idle.push(fn),
      },
      Ci,
      Cc: new Proxy({}, { get: () => ({ getService: () => ({ copyString: nothing }) }) }),
      Components: { isSuccessCode: code => code === 0 },
      PathUtils: app.pathUtils(),
      IOUtils: app.io(),
      Services: {
        prefs: {
          getIntPref: pref, getBoolPref: pref, getStringPref: pref,
          setIntPref: setPref, setBoolPref: setPref, setStringPref: setPref,
          addObserver: (branch, fn) => app.prefObservers.push({ branch, fn }),
          removeObserver: (branch, fn) => (app.prefObservers = app.prefObservers.filter(o => o.fn !== fn || o.branch !== branch)),
        },
        env: { get: () => "", exists: () => false },
        obs: {
          addObserver: (fn, topic) => app.observers.push({ fn, topic }),
          removeObserver: (fn, topic) => (app.observers = app.observers.filter(o => o.fn !== fn || o.topic !== topic)),
          notifyObservers: nothing,
        },
        wm: {
          getEnumerator: type => app.windows.filter(w => w.type === type).map(w => w.context.window),
          getMostRecentWindow: type => app.windows.findLast(w => w.type === type)?.context.window || null,
        },
        ww: {
          // A window the scripts ask for, such as the other windows of a session. As in
          // the browser, it is there a moment later, after timers already due.
          openWindow: () => {
            app.loading++;
            app.clock.add(null, () => {
              app.loading--;
              app.opening.push(app.open());
            }, 50);
          },
        },
        scriptSecurityManager: { getSystemPrincipal: () => ({ system: true }) },
        // the address without its name and password part, as it is shown
        io: { createExposableURI: ({ spec }) => ({ spec: spec.replace(/\/\/[^\/?#]*@/, "//") }),
          newURI: url => {
          let u = new URL(url);
          return { spec: u.href, host: u.host };
        } },
        eTLD: { getKnownPublicSuffixFromHost: () => "" },
        prompt: {
          BUTTON_POS_0: 1, BUTTON_POS_1: 256, BUTTON_TITLE_IS_STRING: 127,
          confirmEx: (...args) => (win.prompts.push(args[1]), win.confirmAnswer),
        },
      },
      // Parts of the window that have their own tests or need the real engine.
      ColdFoxAgent: { init: nothing, paintButton: nothing, server: {} },
      ColdFoxDownloads: { init: async () => {}, toggle: nothing },
      ColdFoxPasswords: quiet,
      ColdFoxDialogs: { sync: nothing, has: b => !!b.dialog },
      ColdFoxSecurity: { covers: () => false, problem: () => null, render: nothing, locationChanged: nothing },
      ColdFoxReader: { init: nothing, render: nothing, pageUrl: url => url },
      ColdFoxFullscreen: { leave: nothing },
      leaveFullScreen: nothing,
      ColdFoxDefault: { upgrade: nothing },
      Home: { show: nothing, hide: nothing },
      Prefs: { open: nothing, refresh: nothing, sync: nothing },
      renderPopups: nothing,
    };
  }
}

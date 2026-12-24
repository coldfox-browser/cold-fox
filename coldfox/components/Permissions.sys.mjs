/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Site permissions: location, camera, microphone and notifications. The engine asks,
// this decides from what the person remembered or has the window show a prompt.
// Nothing is ever granted without a click; everything else is refused.

const PROMPT_CID = Components.ID("{9c1f4a2e-5d7b-4e36-a0c8-3f6b2d9e1a75}");
const PROMPT_CONTRACT = "@mozilla.org/content-permission/prompt;1";

// Engine request type -> permission manager key.
const CONTENT_TYPES = { geolocation: "geo", "desktop-notification": "desktop-notification" };
const MEDIA_KEYS = ["camera", "microphone"];

// Refused by the person on this page: do not ask again until it is reloaded.
const refused = new WeakMap();
const capturing = new WeakSet();

export const ColdFoxPermissions = {
  // The last two are not asked through the bar: autoplay is allowed from the padlock's
  // card, plain http from the engine's HTTPS-Only warning.
  LABELS: { geo: "Location", camera: "Camera", microphone: "Microphone", "desktop-notification": "Notifications",
    "autoplay-media": "Autoplay", "https-only-load-insecure": "Plain http" },

  initialized: false,

  init() {
    if (this.initialized) {
      return;
    }
    this.initialized = true;
    const prompter = {
      QueryInterface: ChromeUtils.generateQI(["nsIContentPermissionPrompt"]),
      prompt: request => this.prompt(request),
    };
    Components.manager.QueryInterface(Ci.nsIComponentRegistrar).registerFactory(
      PROMPT_CID, "ColdFoxPermissionPrompt", PROMPT_CONTRACT,
      { QueryInterface: ChromeUtils.generateQI([Ci.nsIFactory]), createInstance: iid => prompter.QueryInterface(iid) });
    // Camera and microphone do not go through the prompt service: the engine
    // announces them in the page's process and waits for an answer there.
    ChromeUtils.registerWindowActor("ColdFoxPermissions", {
      parent: { esModuleURI: "resource:///modules/PermissionsParent.sys.mjs" },
      child: { esModuleURI: "resource:///modules/PermissionsChild.sys.mjs" },
      allFrames: true,
      safeForUntrustedWebProcess: true,
    });
    ChromeUtils.registerProcessActor("ColdFoxMediaRequest", {
      child: { esModuleURI: "resource:///modules/PermissionsChild.sys.mjs", observers: ["getUserMedia:request"] },
      safeForUntrustedWebProcess: true,
    });
  },

  // nsIContentPermissionPrompt: location and notifications.
  prompt(request) {
    const answer = ok => {
      try {
        ok ? request.allow() : request.cancel();
      } catch (e) {
        // the page is already gone
      }
    };
    try {
      let types = request.types.QueryInterface(Ci.nsIArray);
      let key = types.length === 1 && CONTENT_TYPES[types.queryElementAt(0, Ci.nsIContentPermissionType).type];
      if (!key) {
        answer(false);
        return;
      }
      this.decide(request.element, {
        keys: [key],
        requester: request.principal,
        // Who the engine will look the permission up for: the top page when delegated.
        owner: request.getDelegatePrincipal(key),
        unsafeDelegation: request.isRequestDelegatedToUnsafeThirdParty,
      }).then(answer, e => {
        console.error(e);
        answer(false);
      });
    } catch (e) {
      console.error(e);
      answer(false);
    }
  },

  // Camera and microphone, asked by the window global of one frame.
  async requestMedia(frame, browser, { types, unsafeDelegation }) {
    let keys = MEDIA_KEYS.filter(k => types.includes(k));
    if (!keys.length || keys.length !== types.length) {
      return false;
    }
    let page = browser?.browsingContext?.currentWindowGlobal;
    let ok = await this.decide(browser, {
      keys,
      requester: frame.documentPrincipal,
      owner: frame.browsingContext.top.currentWindowGlobal.documentPrincipal,
      unsafeDelegation,
    });
    if (ok && page) {
      capturing.add(page);
    }
    return ok;
  },

  // A page that was given the camera or microphone must not be put to sleep:
  // that would drop the call.
  isCapturing(browser) {
    let page = browser?.browsingContext?.currentWindowGlobal;
    return !!page && capturing.has(page);
  },

  async decide(browser, { keys, requester, owner, unsafeDelegation }) {
    let page = browser?.browsingContext?.currentWindowGlobal;
    if (!page || !requester || !owner) {
      return false;
    }
    let states = keys.map(k => Services.perms.testExactPermissionFromPrincipal(owner, k));
    if (states.includes(Services.perms.DENY_ACTION)) {
      return false;
    }
    // A frame allowed with allow="... *" may have navigated anywhere: ask every time.
    if (!unsafeDelegation && states.every(s => s === Services.perms.ALLOW_ACTION)) {
      return true;
    }
    // Only web pages and local files can be named honestly in a prompt.
    let webPage = p => p.isContentPrincipal && ["http", "https", "file"].some(s => p.schemeIs(s));
    let bar = browser.ownerDocument.defaultView.ColdFoxPermissionBar;
    let id = requester.origin + " " + keys.join();
    if (!bar || !webPage(requester) || !webPage(owner) || refused.get(page)?.has(id)) {
      return false;
    }
    const name = p => (p.schemeIs("file") ? "This local file" : p.originNoSuffix);
    let answer = await bar.ask(browser, {
      id,
      keys,
      origin: name(requester),
      embeddedIn: requester.origin === owner.origin ? "" : name(owner),
      canRemember: !unsafeDelegation,
    });
    if (!answer) {
      return false; // the page went away before the person answered
    }
    if (!answer.allow) {
      if (!refused.has(page)) {
        refused.set(page, new Set());
      }
      refused.get(page).add(id);
    }
    for (let key of keys) {
      let action = answer.allow ? Services.perms.ALLOW_ACTION : Services.perms.DENY_ACTION;
      if (answer.remember && !unsafeDelegation) {
        Services.perms.addFromPrincipal(owner, key, action);
      } else if (answer.allow && key === "desktop-notification") {
        // The engine reads this one from the permission manager each time it
        // shows a notification, so "just this once" lasts until Cold Fox closes.
        Services.perms.addFromPrincipal(owner, key, action, Services.perms.EXPIRE_SESSION);
      }
    }
    return answer.allow;
  },

  // What Settings lists.
  list() {
    return Services.perms.all
      // A private window's choices are kept in memory until it closes, and never listed:
      // the list would show a normal window which sites were visited privately.
      .filter(p => this.LABELS[p.type] && !p.principal.privateBrowsingId &&
        ["http", "https", "file"].some(s => p.principal.schemeIs(s)))
      .sort((a, b) => a.principal.origin.localeCompare(b.principal.origin) || a.type.localeCompare(b.type));
  },
};

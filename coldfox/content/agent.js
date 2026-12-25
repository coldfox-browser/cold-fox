/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// AI agent link: lets an agent such as Claude look at the open pages through a local
// MCP server. Off by default; one switch in Settings, and one on the toolbar while on.

const PREF_AGENT = "coldfox.agent.enabled";
const PREF_AGENT_TOKEN = "coldfox.agent.token";
const PREF_AGENT_PORT = "coldfox.agent.port";
const PREF_AGENT_SENSITIVE = "coldfox.agent.sensitive";

const ColdFoxAgent = {
  _mod: null,
  _registered: false,

  get server() {
    this._mod ||= ChromeUtils.importESModule("resource:///modules/AgentServer.sys.mjs").AgentServer;
    return this._mod;
  },

  get enabled() {
    return Services.prefs.getBoolPref(PREF_AGENT, false);
  },

  get token() {
    let t = Services.prefs.getStringPref(PREF_AGENT_TOKEN, "");
    if (!t) {
      t = this.newToken();
    }
    return t;
  },

  newToken() {
    let bytes = crypto.getRandomValues(new Uint8Array(24));
    let t = [...bytes].map(b => b.toString(16).padStart(2, "0")).join("");
    Services.prefs.setStringPref(PREF_AGENT_TOKEN, t);
    if (this.server.running) {
      this.server.token = t;
    }
    return t;
  },

  get url() {
    let port = this.server.running ? this.server.port : Services.prefs.getIntPref(PREF_AGENT_PORT, 17890);
    return "http://127.0.0.1:" + port + "/mcp";
  },

  get command() {
    return 'claude mcp add --transport http cold-fox ' + this.url + ' --header "Authorization: Bearer ' + this.token + '"';
  },

  get status() {
    if (!this.enabled) {
      return "Off. No agent can see your pages.";
    }
    let last = this.server.lastUse;
    if (last && Date.now() - last < 120000) {
      return tr("On. An agent used the link {n} s ago.", { n: Math.max(1, Math.round((Date.now() - last) / 1000)) });
    }
    return "On. Waiting for an agent to connect.";
  },

  init() {
    this.registerActor();
    if (PRIVATE) {
      return; // no button, and the running server stays on the normal window
    }
    $("agent-btn").addEventListener("click", () => this.setEnabled(false));
    if (this.enabled) {
      this.start();
    }
    this.paintButton();
  },

  registerActor() {
    if (this._registered) {
      return;
    }
    this._registered = true;
    try {
      ChromeUtils.registerWindowActor("ColdFoxAgent", {
        parent: { esModuleURI: "resource:///modules/AgentParent.sys.mjs" },
        child: { esModuleURI: "resource:///modules/AgentChild.sys.mjs" },
        allFrames: true,
        remoteTypes: ["web"],
        safeForUntrustedWebProcess: true,
      });
    } catch (e) {
      // already registered
    }
  },

  start() {
    try {
      let port = this.server.start({ port: Services.prefs.getIntPref(PREF_AGENT_PORT, 17890), token: this.token, host: this.host() });
      Services.prefs.setIntPref(PREF_AGENT_PORT, port);
      this.server.onUse = () => this.paintButton();
    } catch (e) {
      console.error("agent server", e);
      Services.prefs.setBoolPref(PREF_AGENT, false);
      showToast("The AI agent link could not start.");
    }
  },

  setEnabled(on) {
    if (PRIVATE) {
      showToast("Change the AI agent link in a normal window.");
      return;
    }
    Services.prefs.setBoolPref(PREF_AGENT, on);
    if (on) {
      this.start();
      showToast("AI agent link is on. Agents can read your open pages.");
    } else {
      this.server.stop();
      this.server.lastUse = 0;
      showToast("AI agent link is off.");
    }
    this.paintButton();
    ColdFoxAgentListeners.forEach(f => f());
  },

  paintButton() {
    let b = $("agent-btn");
    b.hidden = !this.enabled;
    b.toggleAttribute("active", this.enabled && Date.now() - this.server.lastUse < 120000);
    b.title = this.enabled ? "AI agent link is on. Click to turn it off." : "AI agent link";
  },

  async hasPasswordField(wg) {
    for (let context of wg.browsingContext.getAllBrowsingContextsInSubtree()) {
      try {
        if (await context.currentWindowGlobal?.getActor("ColdFoxAgent").sendQuery("sensitive")) {
          return true;
        }
      } catch (e) {
        // A frame that cannot be asked is treated as if it had one.
        console.error(e);
        return true;
      }
    }
    return false;
  },

  host() {
    // an agent is never shown a private window
    if (PRIVATE) {
      return this.server.host;
    }
    const tabInfo = t => ({
      id: t.id,
      title: t.browser?.contentTitle || t.title,
      url: t.browser?.currentURI?.spec || t.url,
      active: t === selected,
      sleeping: !!t.sleeping && !t.crashed,
      crashed: !!t.crashed,
      kind: t.home ? "start page" : t.prefs ? "settings" : "web",
    });
    return {
      listTabs: () => tabs.map(tabInfo),
      readTab: async id => {
        let tab = id == null ? selected : tabs.find(t => t.id === id);
        if (!tab) {
          throw new Error("no such tab");
        }
        if (tab.home || tab.prefs || !tab.browser) {
          throw new Error(tab.crashed ? "that tab crashed" : tab.sleeping ? "that tab is asleep" : tab.pending ? "that tab is not loaded yet" : "that tab is a Cold Fox page, not a website");
        }
        let spec = tab.browser.currentURI?.spec || "";
        if (!/^https?:/.test(spec)) {
          throw new Error("only websites can be read");
        }
        let wg = tab.browser.browsingContext?.currentWindowGlobal;
        if (!wg) {
          throw new Error("the page is not ready");
        }
        let actor;
        try {
          actor = wg.getActor("ColdFoxAgent");
        } catch (e) {
          throw new Error("actor: " + e.message + " remoteType=" + tab.browser.remoteType + " uri=" + wg.documentURI?.spec);
        }
        let allowSensitive = Services.prefs.getBoolPref(PREF_AGENT_SENSITIVE, false);
        let data = await actor.sendQuery("read", { allowSensitive });
        if (!data) {
          throw new Error("the page did not answer");
        }
        // A password field in a frame hides the page too, as it does for screenshots.
        if (!allowSensitive && !data.sensitive && (await this.hasPasswordField(wg))) {
          data = { url: data.url, title: data.title, sensitive: true };
        }
        if (data.sensitive && !data.text) {
          data.note = "This page has a password field, so its content is hidden. You can allow this in Cold Fox Settings, AI agent.";
        }
        data.tab_id = tab.id;
        return data;
      },
      screenshot: async () => {
        let tab = selected;
        let wg = tab?.browser?.browsingContext?.currentWindowGlobal;
        if (!wg || !/^https?:/.test(tab.browser.currentURI?.spec || "")) {
          throw new Error("the active tab is not a website");
        }
        // The picture shows every frame, so a password field in any of them hides it, the
        // same as the page's text.
        if (!Services.prefs.getBoolPref(PREF_AGENT_SENSITIVE, false) && (await this.hasPasswordField(wg))) {
          throw new Error("This page has a password field, so it cannot be captured. You can allow this in Cold Fox Settings, AI agent.");
        }
        let bmp = await wg.drawSnapshot(null, 1, "rgb(255,255,255)");
        let canvas = document.createElementNS("http://www.w3.org/1999/xhtml", "canvas");
        canvas.width = bmp.width;
        canvas.height = bmp.height;
        canvas.getContext("2d").drawImage(bmp, 0, 0);
        bmp.close?.();
        return canvas.toDataURL("image/jpeg", 0.7).split(",")[1];
      },
    };
  },
};
const ColdFoxAgentListeners = [];

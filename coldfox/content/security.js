/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

// The padlock left of the address, the certificate card it opens, and our own page for
// sites that could not be loaded. There is on purpose no way past a bad certificate.
// With HTTPS-Only on, the engine's own warning page covers the addresses it upgraded from
// http and offers to open them unencrypted.

const NET_PROBLEMS = {
  dnsNotFound: "No site was found at this address. Check the spelling and your connection.",
  connectionFailure: "The site did not accept the connection. It may be down.",
  netTimeout: "The site took too long to answer.",
  netReset: "The connection was cut before the page arrived.",
  netInterrupt: "The connection was cut while the page was loading.",
  netOffline: "You seem to be offline.",
  redirectLoop: "The site keeps redirecting in a circle.",
  deniedPortAccess: "This address uses a port that browsers do not open.",
  unknownProtocolFound: "Cold Fox cannot open this kind of address.",
  fileNotFound: "There is no file at this path.",
  proxyConnectFailure: "The proxy server refused the connection.",
  proxyResolveFailure: "The proxy server could not be found.",
};

const CERT_PROBLEMS = {
  MOZILLA_PKIX_ERROR_SELF_SIGNED_CERT: "The site signed its own certificate, so nobody vouches for it.",
  SEC_ERROR_UNKNOWN_ISSUER: "The certificate comes from an issuer that Cold Fox does not trust.",
  SEC_ERROR_EXPIRED_CERTIFICATE: "The certificate has expired. Check your computer's clock too.",
  MOZILLA_PKIX_ERROR_NOT_YET_VALID_CERTIFICATE: "The certificate is not valid yet. Check your computer's clock too.",
  SSL_ERROR_BAD_CERT_DOMAIN: "The certificate belongs to a different site.",
  SEC_ERROR_REVOKED_CERTIFICATE: "The issuer has withdrawn this certificate.",
};

const ColdFoxSecurity = {
  card: null,
  cardFor: "",
  shownError: "",

  init() {
    // The only place the window learns why a secure connection failed: there is no error
    // page for it in this build, and the previous page just stays on screen.
    const observer = subject => this.pageArrived(subject.QueryInterface(Ci.nsIChannel));
    Services.obs.addObserver(observer, "http-on-stop-request");
    window.addEventListener("unload", () => Services.obs.removeObserver(observer, "http-on-stop-request"), { once: true });

    this.card = el("div", { id: "secpanel", role: "dialog", "aria-label": "Connection security", tabindex: "-1", hidden: "hidden" });
    document.body.append(this.card);
    $("sitesec").addEventListener("click", () => (this.card.hidden ? this.openCard() : this.closeCard()));
    window.addEventListener("mousedown", e => {
      if (!e.target.closest?.("#secpanel, #sitesec")) {
        this.closeCard();
      }
    }, true);
    window.addEventListener("keydown", e => {
      if (e.key === "Escape" && !this.card.hidden) {
        this.closeCard();
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    }, true);
    window.addEventListener("blur", () => this.closeCard());
    // Reload on an error page means "try that address again": the engine itself would
    // reload the page that is still underneath a refused certificate, or the page before
    // an address it never put into the tab's history.
    const retry = e => {
      if (this.problem(selected)) {
        e.preventDefault();
        e.stopImmediatePropagation();
        this.retry(selected);
      }
    };
    window.addEventListener("keydown", e => {
      if (e.key === "F5" || (e.ctrlKey && !e.altKey && e.key.toLowerCase() === "r")) {
        retry(e);
      }
    }, true);
    window.addEventListener("click", e => {
      if (e.target.closest?.("#reload")) {
        retry(e);
      }
    }, true);
  },

  retry(tab) {
    let url = tab.url;
    tab.tlsError = null;
    load(tab, url);
    refresh();
  },

  // A top-level page finished arriving, or failed to.
  pageArrived(channel) {
    if (channel.loadInfo.externalContentPolicyType !== Ci.nsIContentPolicy.TYPE_DOCUMENT) {
      return;
    }
    let id = channel.loadInfo.browsingContextID;
    let tab = tabs.find(t => t.browser?.browsingContext?.id === id);
    if (!tab) {
      return;
    }
    if (Components.isSuccessCode(channel.status)) {
      tab.tlsError = null;
      return;
    }
    // Error module 21 of the engine: certificates and TLS.
    if (((channel.status & 0x7fff0000) >>> 16) !== 0x5a) {
      return;
    }
    // An http address that HTTPS-Only tried over https: the engine's warning page follows,
    // with the way on to the http one. An address asked for as https gets our page as ever,
    // and so does one the engine did not upgrade itself (your own network, a site allowed over
    // http) that redirects to a bad https: the engine has no warning for those.
    const L = Ci.nsILoadInfo;
    if (Services.prefs.getBoolPref("dom.security.https_only_mode", false) && channel.originalURI.schemeIs("http") &&
        !(channel.loadInfo.httpsOnlyStatus & (L.HTTPS_ONLY_UNINITIALIZED | L.HTTPS_ONLY_EXEMPT))) {
      tab.tlsError = null;
      return;
    }
    tab.url = channel.URI.spec;
    tab.tlsError = { url: tab.url, info: channel.securityInfo };
    refresh();
  },

  // The engine's "Go Back" loads a blank page when the HTTPS-Only warning is the first
  // thing the tab ever had: the start page belongs there instead.
  locationChanged(tab, spec) {
    let browser = tab.browser;
    let warned = tab.httpsWarning;
    tab.httpsWarning = !!browser.documentURI?.spec.startsWith("about:httpsonlyerror");
    if (warned && spec === "about:blank" && !browser.canGoForward) {
      // not from inside the notification: the page is removed
      setTimeout(() => {
        // unless another address has been asked for in the meantime
        if (tabs.includes(tab) && tab.browser === browser && tab.url === "about:blank") {
          showStartPage(tab);
        }
      });
    }
  },

  // Whether the page in the tab may start video and sound by itself, as far as this site
  // goes. Null when there is nothing to choose: no web page, or autoplay is allowed anyway.
  autoplay(tab) {
    let b = tab?.browser;
    if (!b || this.problem(tab) || Services.prefs.getIntPref("media.autoplay.default", 1) === 0) {
      return null;
    }
    let principal = b.contentPrincipal;
    if (!b.currentURI?.spec.match(/^https?:/i) || !principal?.isContentPrincipal) {
      return null;
    }
    return {
      principal,
      allowed: Services.perms.testExactPermissionFromPrincipal(principal, "autoplay-media") === Services.perms.ALLOW_ACTION,
    };
  },

  setAutoplay(principal, allow) {
    if (allow) {
      Services.perms.addFromPrincipal(principal, "autoplay-media", Services.perms.ALLOW_ACTION);
    } else {
      Services.perms.removeFromPrincipal(principal, "autoplay-media");
    }
  },

  autoplayRow(tab) {
    let now = this.autoplay(tab);
    if (!now) {
      return null;
    }
    let allowed = now.allowed;
    let note = el("p", { class: "sec-note", role: "status" });
    let button = el("button", { type: "button", class: "pswitch", role: "switch", id: "sec-autoplay", "aria-labelledby": "sec-autoplay-label" }, el("i"));
    const paint = () => {
      button.toggleAttribute("on", allowed);
      button.setAttribute("aria-checked", String(allowed));
    };
    button.addEventListener("click", () => {
      allowed = !allowed;
      this.setAutoplay(now.principal, allowed);
      paint();
      // no reload by itself: a half-filled form on the page would be lost
      note.textContent = "Reload the page to apply.";
    });
    paint();
    return el("div", { class: "sec-autoplay" },
      el("div", {}, el("span", { id: "sec-autoplay-label", text: "Allow autoplay on this site" }), button), note);
  },

  // Why the tab's address could not be shown, or null.
  problem(tab) {
    let b = tab?.browser;
    if (!b) {
      return null;
    }
    let tls = tab.tlsError;
    if (tls && tls.url === tab.url) {
      let code = tls.info?.errorCodeString || "";
      let cert = /^(SEC_ERROR_|MOZILLA_PKIX_ERROR_)|BAD_CERT/.test(code);
      return {
        url: tls.url,
        code,
        cert,
        info: tls.info,
        title: tr(cert ? "Certificate problem" : "Secure connection failed"),
        text: cert
          ? tr(CERT_PROBLEMS[code] || "The site's certificate could not be verified.") + " " +
            tr("Someone could be pretending to be this site, so Cold Fox did not open it.")
          : "Cold Fox and the site could not set up an encrypted connection.",
      };
    }
    let doc = b.documentURI?.spec || "";
    if (doc.startsWith("about:neterror?") && b.currentURI?.spec === tab.url) {
      let code = new URLSearchParams(doc.slice(doc.indexOf("?") + 1)).get("e") || "";
      return { url: tab.url, code, cert: false, title: tr("Page not loaded"), text: NET_PROBLEMS[code] || "Cold Fox could not load this page." };
    }
    return null;
  },

  // What the padlock says about the address, or null for no padlock.
  level(tab) {
    let b = tab?.browser;
    if (!b || tab.home || tab.prefs) {
      return null;
    }
    let problem = this.problem(tab);
    if (problem) {
      return problem.cert ? { level: "danger", label: "Certificate problem" } : null;
    }
    // Only speak about the page that is really there: not while another one is on its way.
    let uri = b.currentURI;
    if (!uri || uri.spec !== tab.url) {
      return null;
    }
    if (uri.spec.startsWith("about:reader?")) {
      return this.readerLevel(b);
    }
    if (uri.schemeIs("http")) {
      return { level: "insecure", label: "Not secure" };
    }
    if (!uri.schemeIs("https")) {
      return null;
    }
    const W = Ci.nsIWebProgressListener;
    let state = b.securityUI?.state || 0;
    if (state & W.STATE_CERT_USER_OVERRIDDEN) {
      return { level: "danger", label: "Certificate problem" };
    }
    if (state & W.STATE_IS_SECURE) {
      return { level: "secure", label: "" };
    }
    return state & W.STATE_IS_BROKEN ? { level: "insecure", label: "Not fully secure" } : null;
  },

  // Reader view shows what came over the original page's connection, so it keeps that
  // page's mark. A reader page brought back later has none for https: nothing is known.
  readerLevel(b) {
    let url = ColdFoxReader.pageUrl(b.currentURI.spec).replace(/#.*/, "");
    if (/^http:/i.test(url)) {
      return { level: "insecure", label: "Not secure" };
    }
    return b.coldfoxReaderFrom?.url === url ? b.coldfoxReaderFrom.level : null;
  },

  render() {
    let button = $("sitesec");
    let now = this.level(selected);
    button.hidden = !now;
    if (now) {
      let key = now.level + now.label;
      if (button.dataset.key !== key) {
        button.dataset.key = key;
        button.setAttribute("level", now.level);
        button.title = now.label || "Connection is secure";
        button.replaceChildren(el("span", { class: "pico", "aria-hidden": "true", text: now.level === "secure" ? "\uE72E" : "\uE7BA" }),
          ...(now.label ? [el("span", { text: now.label })] : []));
      }
    }
    if (!this.card.hidden && this.cardFor !== this.cardKey()) {
      this.closeCard();
    }
    this.renderError();
  },

  cardKey() {
    return selected ? selected.id + " " + selected.url + " " + $("sitesec").dataset.key : "";
  },

  openCard() {
    let now = this.level(selected);
    if (!now) {
      return;
    }
    let page = ColdFoxReader.pageUrl(selected.url);
    let cert = page === selected.url
      ? this.problem(selected)?.info?.serverCert || selected.browser.securityUI?.secInfo?.serverCert
      : selected.browser.coldfoxReaderFrom?.cert;
    let uri = Services.io.newURI(page);
    let title = now.level === "secure" ? "Connection is secure" : now.label;
    let text = {
      secure: "What you send to this site and get from it is encrypted.",
      danger: "Do not enter passwords or card numbers here.",
      insecure: uri.schemeIs("http")
        ? "This page came over plain http. Others on the network can read it and change it."
        : "Parts of this page came over an unprotected connection.",
    }[now.level];
    let rows = [["Site", uri.hostPort]];
    // A plain http page has no certificate of its own.
    if (cert && !uri.schemeIs("http")) {
      const day = micros => new Date(micros / 1000).toLocaleDateString(ColdFoxL10n.locale, { year: "numeric", month: "short", day: "numeric" });
      rows.push(
        ["Issued to", cert.commonName || cert.subjectName],
        ["Issued by", [cert.issuerOrganization, cert.issuerCommonName].filter((v, i, a) => v && a.indexOf(v) === i).join(", ")],
        ["Valid from", day(cert.validity.notBefore)],
        ["Valid until", day(cert.validity.notAfter)]);
    }
    this.card.setAttribute("level", now.level);
    this.card.replaceChildren(el("b", { text: title }), el("p", { text }),
      el("dl", {}, ...rows.flatMap(([k, v]) => [el("dt", { text: k }), el("dd", { text: v })])));
    let autoplay = this.autoplayRow(selected);
    if (autoplay) {
      this.card.append(autoplay);
    }
    this.cardFor = this.cardKey();
    let r = $("sitesec").getBoundingClientRect();
    this.card.style.top = r.bottom + 8 + "px";
    this.card.style.left = r.left + "px";
    this.card.hidden = false;
    ColdFoxA11y.opened(this.card, this.card);
  },

  closeCard() {
    if (!this.card.hidden) {
      globalThis.ColdFoxA11y?.closing(this.card);
    }
    this.card.hidden = true;
  },

  renderError() {
    let box = $("loaderror");
    let problem = this.problem(selected);
    let key = problem ? selected.id + " " + problem.url + " " + problem.code : "";
    box.hidden = !problem;
    if (key === this.shownError) {
      return;
    }
    this.shownError = key;
    if (!problem) {
      box.replaceChildren();
      return;
    }
    let tab = selected;
    let back = el("button", { type: "button", class: "action primary", id: "loaderror-back", text: "Back" });
    back.addEventListener("click", () => this.back(tab));
    let again = el("button", { type: "button", class: "action", id: "loaderror-retry", text: "Try again" });
    again.addEventListener("click", () => this.retry(tab));
    box.toggleAttribute("cert", problem.cert);
    box.replaceChildren(el("div", { class: "le-card", role: "alert" },
      el("h1", { text: problem.title }),
      el("p", { class: "le-url", text: shownUrl(problem.url) }),
      el("p", { text: problem.text }),
      el("p", { class: "le-code", text: problem.code }),
      el("div", {}, back, again)));
    if (document.activeElement !== $("urlbar")) {
      back.focus();
    }
  },

  // A refused certificate (or a blocked port) never gets into the tab's history: the current
  // entry is still the page you came from, and "back" means that page, not the one before it.
  covers(tab) {
    if (!this.problem(tab)) {
      return false;
    }
    let history = tab.browser.browsingContext?.sessionHistory;
    return !!history?.count && history.getEntryAtIndex(history.index).URI.spec !== tab.url;
  },

  // Back to whatever was there before the address that failed.
  back(tab) {
    let b = tab.browser;
    let failed = tab.url;
    let shown = b.currentURI?.spec;
    let covered = this.covers(tab);
    tab.tlsError = null;
    if (covered) {
      b.gotoIndex(b.browsingContext.sessionHistory.index);
    } else if (shown !== failed && shown !== "about:blank") {
      // The previous page is still on screen.
      tab.url = shown;
    } else if (b.canGoBack) {
      b.goBack();
    } else {
      // Nothing came before: the start page again.
      showStartPage(tab);
    }
    refresh();
  },
};

window.addEventListener("DOMContentLoaded", () => ColdFoxSecurity.init(), { once: true });

/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Reader view (F9): the article alone, with the engine's own reader page. Text size, font
// and light or dark colours are in the panel on that page.

const ColdFoxReader = {
  init() {
    // The about:reader address, in this process and every page process.
    Services.ppmm.loadProcessScript("chrome://coldfox/content/reader-process.js", true);
    try {
      ChromeUtils.registerWindowActor("ColdFoxReader", {
        parent: { esModuleURI: "resource:///modules/ColdFoxReaderParent.sys.mjs" },
        child: { esModuleURI: "resource:///modules/ColdFoxReaderChild.sys.mjs", events: { DOMContentLoaded: {}, pageshow: { mozSystemGroup: true } } },
        remoteTypes: ["web", "file"],
        safeForUntrustedWebProcess: true,
      });
    } catch (e) {
      // already registered by another window
    }
    $("reader-btn").addEventListener("click", () => this.toggle());
    $("content").addEventListener("coldfox-readable", () => this.render());
  },

  // The article's own address while in reader view; any other address as it is.
  pageUrl(url) {
    if (!url?.startsWith("about:reader?")) {
      return url;
    }
    return new URLSearchParams(url.slice(url.indexOf("?") + 1)).get("url") || url;
  },

  render() {
    let button = $("reader-btn");
    let b = selected?.browser;
    let spec = b?.currentURI?.spec || "";
    let reading = spec.startsWith("about:reader?");
    button.hidden = !(reading || (spec && b.coldfoxArticle === spec));
    button.toggleAttribute("on", reading);
    button.title = reading ? "Close reader view (F9)" : "Reader view (F9)";
  },

  async toggle() {
    let browser = selected?.browser;
    let spec = browser?.currentURI?.spec || "";
    let { ColdFoxReaderParent } = ChromeUtils.importESModule("resource:///modules/ColdFoxReaderParent.sys.mjs");
    try {
      if (spec.startsWith("about:reader?")) {
        ColdFoxReaderParent.leave(browser);
      } else if (!/^(https?|file):/.test(spec)) {
        showToast("No article to read on this page");
      } else {
        // what the padlock says of the page now; reader view goes on saying it
        browser.coldfoxReaderFrom = {
          url: spec.replace(/#.*/, ""),
          level: ColdFoxSecurity.level(selected),
          cert: browser.securityUI?.secInfo?.serverCert,
        };
        if (!(await ColdFoxReaderParent.enter(browser))) {
          showToast("No article to read on this page");
        }
      }
    } catch (e) {
      console.error(e);
      showToast("No article to read on this page");
    }
  },
};

/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Reader view, browser side. A content process is not trusted here: the address an article
// belongs to is always read from the page the message came from, and a reader page is one
// the engine made a reader page, not one that only calls itself that.

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  ReaderMode: "moz-src:///toolkit/components/reader/ReaderMode.sys.mjs",
});

// Articles waiting for their about:reader page, by address.
const articles = new Map();

export class ColdFoxReaderParent extends JSWindowActorParent {
  // Shows the article of this page in reader view. False when there is none.
  static async enter(browser) {
    let page = browser.browsingContext.currentWindowGlobal;
    let url = page.documentURI.spec;
    let article = await page.getActor("ColdFoxReader").sendQuery("parse");
    // The tab may have moved on while the text was being taken out.
    if (!article || browser.browsingContext?.currentWindowGlobal !== page || page.documentURI.spec !== url) {
      return false;
    }
    articles.set(url, article);
    browser.loadURI(Services.io.newURI("about:reader?url=" + encodeURIComponent(url)), {
      triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal(),
    });
    return true;
  }

  // Back to the page itself.
  static leave(browser) {
    let page = browser.browsingContext.currentWindowGlobal;
    let url = lazy.ReaderMode.getOriginalUrl(page.documentURI.spec);
    if (!url || !/^(https?|file):/i.test(url)) {
      return;
    }
    let history = browser.browsingContext.sessionHistory;
    if (history.index > 0 && history.getEntryAtIndex(history.index - 1).URI.spec === url) {
      browser.goBack();
      return;
    }
    // Loaded as the page itself would load it, not with the browser's rights.
    let uri = Services.io.newURI(url);
    browser.loadURI(uri, {
      triggeringPrincipal: Services.scriptSecurityManager.createContentPrincipal(uri, page.documentPrincipal.originAttributes),
      loadFlags: Ci.nsIWebNavigation.LOAD_FLAGS_DISALLOW_INHERIT_PRINCIPAL,
    });
  }

  receiveMessage({ name, data }) {
    let browser = this.browsingContext.top.embedderElement;
    if (!browser || this.browsingContext.parent) {
      return null;
    }
    let spec = this.manager.documentURI?.spec || "";
    // A page process may change its document's address (to any site's reader page, or a
    // file's), but not the principal the engine gave that document.
    let own = this.manager.documentPrincipal?.spec || "";
    let reading = spec.startsWith("about:reader?") && own.startsWith("about:reader?") &&
      lazy.ReaderMode.getOriginalUrl(own) === lazy.ReaderMode.getOriginalUrl(spec);
    if (name === "readable" && !spec.startsWith("about:reader?")) {
      browser.coldfoxArticle = spec;
      browser.dispatchEvent(new browser.documentGlobal.CustomEvent("coldfox-readable", { bubbles: true }));
    } else if (name === "leave" && reading) {
      ColdFoxReaderParent.leave(browser);
    } else if (name === "Reader:GetCachedArticle" && reading && data?.url === lazy.ReaderMode.getOriginalUrl(spec)) {
      let article = articles.get(data.url);
      articles.delete(data.url);
      return article || null;
    } else if (name === "RedirectTo") {
      return true; // the reader downloads the new address itself
    }
    return null;
  }
}

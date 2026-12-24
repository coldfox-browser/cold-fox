/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Saves a page's icon while the page is open, so that the start page never has
// to ask a site for anything later. The icon is loaded on behalf of the page
// (its security policy and the ad blocker apply) and without cookies or logins.

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  NetUtil: "resource://gre/modules/NetUtil.sys.mjs",
});

const MAX_BYTES = 128 * 1024;
// Icons are often served with a generic type.
const ICON_TYPES = /^(image\/|application\/(octet-stream|ico$|x-unknown-content-type))/;

export class ColdFoxIconChild extends JSWindowActorChild {
  handleEvent(event) {
    if (event.target === this.document) {
      this.capture().catch(() => {}); // the page is gone, or has no usable icon
    }
  }

  async capture() {
    let doc = this.document;
    let page = doc.documentURIObject;
    if (!page.schemeIs("http") && !page.schemeIs("https")) {
      return; // for example an error page
    }
    let size = l => parseInt((l.getAttribute("sizes") || "0").split("x")[0], 10) || 0;
    let hrefs = [...doc.querySelectorAll('link[rel~="icon"], link[rel="apple-touch-icon"]')]
      .sort((x, y) => size(y) - size(x))
      .map(l => l.getAttribute("href"))
      .filter(Boolean);
    hrefs.push("/favicon.ico");
    for (let href of hrefs) {
      let uri, data;
      try {
        uri = Services.io.newURI(href, null, doc.baseURIObject);
        if (!["http", "https", "data"].includes(uri.scheme)) {
          continue;
        }
        data = await this.read(uri, doc);
      } catch (e) {
        continue;
      }
      if (data) {
        this.sendAsyncMessage("Icon", { data });
        return;
      }
    }
  }

  // Resolves with the image as a data: URL, or null.
  read(uri, doc) {
    let channel = lazy.NetUtil.newChannel({
      uri,
      loadingNode: doc,
      securityFlags: Ci.nsILoadInfo.SEC_ALLOW_CROSS_ORIGIN_INHERITS_SEC_CONTEXT,
      contentPolicyType: Ci.nsIContentPolicy.TYPE_INTERNAL_IMAGE_FAVICON,
    });
    channel.loadFlags |= Ci.nsIRequest.LOAD_ANONYMOUS;
    return new Promise(resolve => {
      lazy.NetUtil.asyncFetch(channel, (stream, status, request) => {
        try {
          let type = request.contentType;
          let ok = Components.isSuccessCode(status) && ICON_TYPES.test(type) &&
            (!(request instanceof Ci.nsIHttpChannel) || request.requestSucceeded);
          let length = ok ? stream.available() : 0;
          if (!length || length > MAX_BYTES) {
            resolve(null);
            return;
          }
          let binary = lazy.NetUtil.readInputStreamToString(stream, length);
          // Under a generic type the image decoder goes by the bytes.
          resolve("data:" + (type.startsWith("image/") ? type : "image/x-icon") + ";base64," + btoa(binary));
        } catch (e) {
          resolve(null);
        }
      });
    });
  }
}

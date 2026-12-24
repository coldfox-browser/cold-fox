/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Reader view in the page's process: says whether a page is an article, takes the text
// out of it, and drives the engine's about:reader page. The engine's sanitizer strips
// scripts from the article, and about:reader is an ordinary unprivileged page in the site's
// process: nothing from the article runs with the browser's rights.

const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  AboutReader: "moz-src:///toolkit/components/reader/AboutReader.sys.mjs",
  ReaderMode: "moz-src:///toolkit/components/reader/ReaderMode.sys.mjs",
  Readerable: "resource://gre/modules/Readerable.sys.mjs",
});

export class ColdFoxReaderChild extends JSWindowActorChild {
  get isAboutReader() {
    return !!this.document?.documentURI.startsWith("about:reader?");
  }

  handleEvent() {
    if (!this.isAboutReader) {
      if (this.isArticle()) {
        this.sendAsyncMessage("readable");
      }
    } else if (this.document.body && !this.reader) {
      let url = lazy.ReaderMode.getOriginalUrl(this.document.documentURI);
      // Without a ready article the reader downloads the page itself (reload, restored tab).
      // It cannot do that for a local file, so such a tab goes back to the page.
      let article = this.sendQuery("Reader:GetCachedArticle", { url }).then(ready => {
        if (ready || !url?.startsWith("file:")) {
          return ready;
        }
        this.sendAsyncMessage("leave");
        return new Promise(() => {});
      });
      this.reader = new lazy.AboutReader(this, article);
    }
  }

  isArticle() {
    let doc = this.document;
    try {
      return lazy.Readerable.shouldCheckUri(doc.baseURIObject, true) && lazy.Readerable.isProbablyReaderable(doc);
    } catch (e) {
      return false; // not an HTML page
    }
  }

  receiveMessage({ name }) {
    if (name === "parse" && !this.isAboutReader && this.isArticle()) {
      return lazy.ReaderMode.parseDocument(this.document);
    }
    return null;
  }

  // The engine's reader calls these two.
  closeReaderMode() {
    this.sendAsyncMessage("leave");
  }

  readerModeHidden() {
    this.reader?.clearActor();
    this.reader = null;
  }

  didDestroy() {
    this.readerModeHidden();
  }
}

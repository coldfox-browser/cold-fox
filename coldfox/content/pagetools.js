/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Print (to a PDF in Downloads) and Save page (HTML + files folder in Downloads), both silent.

const ColdFoxPageTools = {
  // A safe, unique file path in Downloads for the current tab.
  async targetFile(ext) {
    let dir = await Downloads.getPreferredDownloadsDirectory();
    let name = DownloadPaths.sanitize((selected.title || "page").slice(0, 80)) || "page";
    let file = DownloadPaths.createNiceUniqueFile(new DlFileUtils.File(PathUtils.join(dir, name + ext)));
    return file;
  },

  // Ctrl+P: prints the page into a PDF file. No dialog.
  async print() {
    let b = selected?.browser;
    if (!b || !b.currentURI) {
      return null;
    }
    let file = await this.targetFile(".pdf");
    let settings = Cc["@mozilla.org/gfx/printsettings-service;1"].getService(Ci.nsIPrintSettingsService).createNewPrintSettings();
    settings.outputFormat = Ci.nsIPrintSettings.kOutputFormatPDF;
    settings.outputDestination = Ci.nsIPrintSettings.kOutputDestinationFile;
    settings.toFileName = file.path;
    settings.printSilent = true;
    settings.headerStrLeft = settings.headerStrCenter = settings.headerStrRight = "";
    settings.footerStrLeft = settings.footerStrCenter = settings.footerStrRight = "";
    // Printing works on a hidden copy of the page, like the Firefox print preview does.
    let src = b.browsingContext.top;
    let pv = document.createXULElement("browser");
    pv.setAttribute("type", "content");
    pv.setAttribute("initialBrowsingContextGroupId", src.group.id);
    if (src.currentRemoteType) {
      pv.setAttribute("remoteType", src.currentRemoteType);
      pv.setAttribute("remote", "true");
    }
    pv.style.visibility = "collapse";
    $("content").append(pv);
    try {
      settings.printerName = "Mozilla Save to PDF";
      settings.docURL = b.currentURI.spec;
      await pv.frameLoader.printPreview(settings, src);
      await pv.browsingContext.print(settings);
    } catch (e) {
      (window.__ptlog ||= []).push("print " + e);
      console.error(e);
      showToast("Print failed");
      return null;
    } finally {
      pv.remove();
    }
    showToast("Saved PDF: " + PathUtils.filename(file.path));
    return file.path;
  },

  // Ctrl+S: saves the whole page (HTML and its images, styles, scripts).
  async save() {
    let b = selected?.browser;
    if (!b || !b.currentURI || !/^(https?|file):/.test(b.currentURI.spec)) {
      (window.__ptlog ||= []).push("skip " + b?.currentURI?.spec);
      return null;
    }
    let file = await this.targetFile(".html");
    let folder = file.parent.clone();
    folder.append(file.leafName.replace(/\.html$/, "") + "_files");
    let path = await new Promise(resolve => {
      b.frameLoader.startPersistence(null, {
        onDocumentReady(doc) {
          let persist = Cc["@mozilla.org/embedding/browser/nsWebBrowserPersist;1"].createInstance(Ci.nsIWebBrowserPersist);
          const F = Ci.nsIWebBrowserPersist;
          persist.persistFlags = F.PERSIST_FLAGS_REPLACE_EXISTING_FILES | F.PERSIST_FLAGS_FROM_CACHE | F.PERSIST_FLAGS_AUTODETECT_APPLY_CONVERSION;
          persist.progressListener = {
            QueryInterface: ChromeUtils.generateQI(["nsIWebProgressListener"]),
            onStateChange(w, req, flags, status) {
              if (flags & Ci.nsIWebProgressListener.STATE_STOP) {
                (window.__ptlog ||= []).push("stop result=" + persist.result.toString(16) + " status=" + status.toString(16));
                resolve(Components.isSuccessCode(persist.result) ? file.path : null);
              }
            },
            onProgressChange() {}, onLocationChange() {}, onStatusChange() {}, onSecurityChange() {}, onContentBlockingEvent() {},
          };
          let flags = F.ENCODE_FLAGS_ENCODE_BASIC_ENTITIES | F.ENCODE_FLAGS_DISALLOW_LINE_BREAKING;
          try {
            persist.saveDocument(doc, Services.io.newFileURI(file), folder, "text/html", flags, 80);
          } catch (e) {
            (window.__ptlog ||= []).push("saveDocument " + e);
            resolve(null);
          }
        },
        onError(status) { (window.__ptlog ||= []).push("startPersistence error " + status); resolve(null); },
      });
    });
    showToast(path ? "Saved: " + PathUtils.filename(path) : "Could not save the page");
    return path;
  },
};

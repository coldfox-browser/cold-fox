/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

// Runs in every process. The engine ships the reader view page (about:reader), but its
// address is registered by Firefox's own front end, so Cold Fox registers it here.
(function () {
  const CID = Components.ID("{8d0e1b7a-5c2f-4f4e-9a36-2b1d7c9e4a10}");
  const CONTRACT = "@mozilla.org/network/protocol/about;1?what=reader";
  const registrar = Components.manager.QueryInterface(Ci.nsIComponentRegistrar);
  if (registrar.isCIDRegistered(CID)) {
    return;
  }
  const PAGE = "chrome://global/content/reader/aboutReader.html";
  const about = {
    QueryInterface: ChromeUtils.generateQI(["nsIAboutModule"]),
    // Safe for untrusted content: the engine takes the system rights off the page and puts
    // it in the article site's process. Nothing from the web can link here.
    getURIFlags() {
      const M = Ci.nsIAboutModule;
      return M.URI_SAFE_FOR_UNTRUSTED_CONTENT | M.URI_MUST_LOAD_IN_CHILD | M.ALLOW_SCRIPT | M.HIDE_FROM_ABOUTABOUT;
    },
    newChannel(uri, loadInfo) {
      let channel = Services.io.newChannelFromURIWithLoadInfo(Services.io.newURI(PAGE), loadInfo);
      channel.originalURI = uri;
      return channel;
    },
    getChromeURI() {
      return Services.io.newURI(PAGE);
    },
  };
  registrar.registerFactory(CID, "Cold Fox reader view", CONTRACT, {
    createInstance: iid => about.QueryInterface(iid),
  });
})();

/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

"use strict";

// Page zoom. Each site keeps the zoom you chose for it (SiteZoom.sys.mjs); the others
// get the default from Settings. The address bar shows a zoom that is not the default.

const { SiteZoom } = ChromeUtils.importESModule("resource:///modules/SiteZoom.sys.mjs");

const ZOOMS = [30, 50, 67, 80, 90, 100, 110, 120, 130, 150, 170, 200, 240, 300, 400, 500];
const PREF_ZOOM = "coldfox.zoom.default";

// What is chosen in a private window stays in that window: host -> percent, null for
// "back to the default". Sites it has not touched follow the saved list.
const privateZoom = new Map();

function defaultZoom() {
  let percent = Services.prefs.getIntPref(PREF_ZOOM, 100);
  return percent >= ZOOMS[0] && percent <= ZOOMS.at(-1) ? percent : 100;
}

// The site an address belongs to; null for files and the like, which are not remembered.
// An article in reader view belongs to the site it came from.
function zoomSite(url) {
  try {
    let uri = Services.io.newURI(ColdFoxReader.pageUrl(url));
    return /^https?:/.test(uri.spec) ? uri.host : null;
  } catch (e) {
    return null;
  }
}

function siteZoom(site) {
  let percent = privateZoom.has(site) ? privateZoom.get(site) : SiteZoom.get(site);
  return percent ?? defaultZoom();
}

// Gives the page in a tab the zoom it should have. The engine keeps one zoom per tab, so
// this runs on every new page.
function applyZoom(tab) {
  let browser = tab.browser;
  let url = browser?.currentURI?.spec;
  if (!url || url === "about:blank" || !browser.browsingContext) {
    return;
  }
  let site = zoomSite(url);
  let page = site ? null : url.split("#")[0];
  // A page without a site keeps the zoom you set for as long as you stay on it.
  if (site || tab.zoomPage !== page) {
    browser.fullZoom = (site ? siteZoom(site) : defaultZoom()) / 100;
  }
  tab.zoomPage = page;
}

// Another window chose a zoom, or the default changed.
function applyZoomEverywhere(newDefault) {
  for (let tab of tabs) {
    if (newDefault) {
      tab.zoomPage = undefined;
    }
    applyZoom(tab);
  }
  renderZoom();
}

// The zoom of the page on screen in percent, or null when there is no page.
function shownZoom() {
  let browser = selected?.browser;
  return browser?.browsingContext ? Math.round(browser.fullZoom * 100) : null;
}

// dir: 1 zooms in, -1 out, 0 goes back to the default.
function zoomBy(dir) {
  let current = shownZoom();
  if (current === null) {
    return;
  }
  let next = defaultZoom();
  if (dir > 0) {
    next = ZOOMS.find(z => z > current) ?? ZOOMS.at(-1);
  } else if (dir < 0) {
    next = ZOOMS.findLast(z => z < current) ?? ZOOMS[0];
  }
  let browser = selected.browser;
  let site = zoomSite(browser.currentURI.spec);
  browser.fullZoom = next / 100;
  if (site) {
    let choice = next === defaultZoom() ? null : next;
    if (PRIVATE) {
      privateZoom.set(site, choice);
      applyZoomEverywhere();
    } else {
      SiteZoom.set(site, choice);
    }
  }
  renderZoom();
  showToast(next + "%");
}

// The button in the address bar. A click goes back to the default.
function renderZoom() {
  let percent = shownZoom();
  let button = $("zoom");
  let show = percent !== null && percent !== defaultZoom();
  button.hidden = !show;
  if (show && button.textContent !== percent + "%") {
    button.textContent = percent + "%";
  }
  if (show) {
    button.title = tr("Zoom {percent}%. Reset to {normal}% (Ctrl+0)", { percent, normal: defaultZoom() });
    button.setAttribute("aria-label", button.title);
  }
}

function initZoom() {
  $("zoom").addEventListener("click", () => {
    zoomBy(0);
    selected?.browser?.focus(); // the button is gone now
  });
  // Ctrl + wheel: the page gets the wheel first (maps zoom themselves), and when it
  // leaves it alone the engine asks for a zoom step.
  $("content").addEventListener("DoZoomEnlarge", e => e.target === selected?.browser && zoomBy(1));
  $("content").addEventListener("DoZoomReduce", e => e.target === selected?.browser && zoomBy(-1));
  const follow = () => applyZoomEverywhere();
  Services.obs.addObserver(follow, "coldfox-zoom");
  window.addEventListener("unload", () => Services.obs.removeObserver(follow, "coldfox-zoom"));
}

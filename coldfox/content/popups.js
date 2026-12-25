/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Pop-up and redirect blocking. The engine blocks them; this shows what was blocked
// and lets the person allow one, or always allow a site.

let popupToasted = new WeakSet();

function renderPopups() {
  let btn = document.getElementById("popup-btn");
  if (!btn) {
    return;
  }
  let b = selected?.browser;
  let blocker = b?.popupAndRedirectBlocker;
  let count = 0;
  let redirect = false;
  let dismissed = false;
  try {
    count = blocker ? blocker.getBlockedPopupCount() : 0;
    redirect = blocker ? blocker.isRedirectBlocked() : false;
    dismissed = blocker ? blocker.hasBeenDismissed() : false;
  } catch (e) {
    // page is changing
  }
  let show = (count > 0 || redirect) && !dismissed;
  btn.hidden = !show;
  if (!show) {
    return;
  }
  document.getElementById("popup-count").textContent = count ? String(count) : "";
  btn.title = count ? (count === 1 ? tr("1 pop-up blocked on this page") : tr("{n} pop-ups blocked on this page", { n: count })) : "A redirect was blocked on this page";
  if (b && !popupToasted.has(b.browsingContext?.currentWindowGlobal || b)) {
    popupToasted.add(b.browsingContext?.currentWindowGlobal || b);
    showToast(count ? "Pop-up blocked. Click the icon in the toolbar to allow it." : "Redirect blocked. Click the icon in the toolbar to allow it.");
  }
}

async function popupMenu() {
  let b = selected?.browser;
  let blocker = b?.popupAndRedirectBlocker;
  if (!blocker) {
    return;
  }
  let items = [];
  let popups = await blocker.getBlockedPopups();
  for (let p of popups.slice(0, 8)) {
    let label = p.popupWindowURISpec || "about:blank";
    items.push({ label: tr("Open {address}", { address: label.length > 46 ? label.slice(0, 44) + "\u2026" : label }), action: () => blocker.unblockPopup(p.browsingContext, p.innerWindowId, p.reportIndex) });
  }
  if (popups.length > 1) {
    items.push({ label: "Open all", action: () => blocker.unblockAllPopups() });
  }
  if (blocker.isRedirectBlocked()) {
    items.push({ label: "Follow the blocked redirect", action: () => blocker.unblockFirstRedirect() });
  }
  let host = "";
  try {
    host = b.currentURI.host;
  } catch (e) {}
  if (host) {
    items.push({ sep: true }, { label: tr("Always allow pop-ups from {site}", { site: host }), action: () => {
      Services.perms.addFromPrincipal(b.contentPrincipal, "popup", Services.perms.ALLOW_ACTION);
      blocker.unblockAllPopups();
      showToast(tr("Pop-ups from {site} are allowed from now on.", { site: host }));
    } });
  }
  items.push({ label: "Hide this icon", action: () => {
    blocker.eventCallback("dismissed");
    renderPopups();
  } });
  let r = document.getElementById("popup-btn").getBoundingClientRect();
  showMenu(items, r.left - 120, r.bottom + 6);
}

window.addEventListener("DOMContentLoaded", () => document.getElementById("popup-btn").addEventListener("click", popupMenu), { once: true });

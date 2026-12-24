/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// The engine asks this when a login form was submitted; the window of the page shows the
// question (content/passwords.js). It lives in a module: the engine keeps it for as long as
// the browser runs, and made in a window it would keep that window in memory after it closed.

const barOf = browser => browser.ownerDocument.defaultView.coldfoxPasswords;

const prompter = {
  QueryInterface: ChromeUtils.generateQI([Ci.nsILoginManagerPrompter]),
  init() {},
  promptToSavePassword(browser, login, dismissed) {
    return barOf(browser).ask(browser, login, null, dismissed);
  },
  promptToChangePassword(browser, oldLogin, newLogin, dismissed) {
    return barOf(browser).ask(browser, newLogin, oldLogin, dismissed);
  },
  async promptToChangePasswordWithUsernames(browser, logins, newLogin) {
    let old = logins.find(l => l.username == newLogin.username) || logins[0];
    return barOf(browser).ask(browser, newLogin, old, false);
  },
};

let registered = false;

export function registerPasswordPrompter() {
  if (registered) {
    return;
  }
  Components.manager.QueryInterface(Ci.nsIComponentRegistrar).registerFactory(
    Components.ID("{3b7e1c52-90d4-4a1f-8e6b-71c2a5d09f43}"), "ColdFoxPasswordPrompter",
    "@mozilla.org/login-manager/prompter;1",
    { QueryInterface: ChromeUtils.generateQI([Ci.nsIFactory]), createInstance: iid => prompter.QueryInterface(iid) });
  registered = true;
}

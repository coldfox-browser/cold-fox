/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

// Password manager. The engine finds login forms, fills them and tells us when a
// form was submitted. This file replaces the Firefox doorhanger with our own bar.

const { PrivateBrowsingUtils } = ChromeUtils.importESModule("resource://gre/modules/PrivateBrowsingUtils.sys.mjs");

const ColdFoxPasswords = {
  bar: null,

  init() {
    this.bar = document.getElementById("pwbar");
    window.coldfoxPasswords = this;
    const self = this;
    // The prompter is registered once, by the first window: ask in the window of the page.
    const barOf = browser => browser.ownerDocument.defaultView.coldfoxPasswords || self;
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
    try {
      Components.manager.QueryInterface(Ci.nsIComponentRegistrar).registerFactory(
        Components.ID("{3b7e1c52-90d4-4a1f-8e6b-71c2a5d09f43}"), "ColdFoxPasswordPrompter",
        "@mozilla.org/login-manager/prompter;1",
        { QueryInterface: ChromeUtils.generateQI([Ci.nsIFactory]), createInstance: iid => prompter.QueryInterface(iid) });
    } catch (e) {
      console.error("password prompter", e);
    }
    this.bar.querySelector(".pw-no").addEventListener("click", () => this.hide());
  },

  hide() {
    this.bar.hidden = true;
    this.pending = null;
    this.clearAccounts();
  },

  clearAccounts() {
    this.choice = null;
    this.bar.querySelectorAll(".pw-account").forEach(b => b.remove());
  },

  // Shows the bar. oldLogin set = update an existing login.
  ask(browser, login, oldLogin, dismissed) {
    (window.__cfh ||= []).push("pwask dismissed=" + dismissed + " private=" + PrivateBrowsingUtils?.isBrowserPrivate?.(browser) + " pw=" + !!login.password);
    if (dismissed || PrivateBrowsingUtils?.isBrowserPrivate?.(browser) || !login.password) {
      return { dismiss() {} };
    }
    let host = login.origin.replace(/^https?:\/\//, "");
    let update = !!oldLogin;
    let who = login.username || "this account";
    this.bar.querySelector(".pw-text").textContent = update
      ? "Update the saved password for " + who + " on " + host + "?"
      : "Save the password for " + who + " on " + host + "?";
    let yes = this.bar.querySelector(".pw-yes");
    let never = this.bar.querySelector(".pw-never");
    yes.textContent = update ? "Update" : "Save";
    yes.hidden = false;
    never.hidden = update;
    const apply = async target => {
      try {
        if (update) {
          let n = login.clone();
          // A form without a username field must not erase the saved one.
          n.username ||= target.username;
          n.usernameField ||= target.usernameField;
          await Services.logins.modifyLoginAsync(target, n);
        } else {
          await Services.logins.addLoginAsync(login);
        }
        showToast(update ? "Password updated." : "Password saved.");
        sfx?.("bookmark");
      } catch (e) {
        console.error(e);
        showToast("Could not save the password.");
      }
      this.hide();
    };
    yes.onclick = () => apply(oldLogin);
    this.clearAccounts();
    // Without a username in the form the engine cannot always tell which account
    // changed its password, and oldLogin is then only a guess.
    if (update && !login.username) {
      yes.hidden = true;
      this.pickAccount(login, host, apply).catch(e => {
        console.error(e);
        this.hide();
      });
    }
    never.onclick = () => {
      Services.logins.setLoginSavingEnabled(login.origin, false);
      showToast("Cold Fox will not ask again for " + host + ".");
      this.hide();
    };
    this.pending = browser;
    this.bar.hidden = false;
    return { dismiss: () => this.hide() };
  },

  // Offers "Update" for the only saved account, or one button per account.
  async pickAccount(login, host, apply) {
    let choice = (this.choice = {});
    const { LoginManagerParent } = ChromeUtils.importESModule("resource://gre/modules/LoginManagerParent.sys.mjs");
    let accounts = await LoginManagerParent.searchAndDedupeLogins(login.origin, { formActionOrigin: login.formActionOrigin });
    if (this.choice !== choice) {
      return; // the bar was closed or shows another question by now
    }
    let yes = this.bar.querySelector(".pw-yes");
    if (accounts.length == 1) {
      yes.onclick = () => apply(accounts[0]);
      yes.hidden = false;
      return;
    }
    if (!accounts.length) {
      this.hide();
      return;
    }
    this.bar.querySelector(".pw-text").textContent = "Which account on " + host + " should get the new password?";
    for (let account of accounts) {
      let button = el("button", { type: "button", class: "pw-account", text: account.username || "(no username)" });
      button.onclick = () => apply(account);
      this.bar.querySelector(".pw-never").before(button);
    }
  },

  list() {
    return Services.logins.getAllLogins();
  },
};
